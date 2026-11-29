package com.cosmerearchives.silverlight;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class BackgroundSyncTest {
    @Test public void savesWhileLockedAndStopsAtSafeBoundaries() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            instrumentation.getUiAutomation().grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        Activity activity = instrumentation.startActivitySync(new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        var power = context.getSystemService(PowerManager.class);
        var notifications = context.getSystemService(NotificationManager.class);
        try {
            await(activity, "typeof installAutoSync === 'function' && typeof document.querySelector('#driveSync')?.onclick === 'function'", "true");
            evaluate(activity, """
                (async()=>{
                  Object.defineProperty(navigator,'onLine',{configurable:true,value:true});
                  const db=await new Promise((resolve,reject)=>{
                    const request=indexedDB.open('background-sync-test',1);
                    request.onupgradeneeded=()=>request.result.createObjectStore('workspace');
                    request.onsuccess=()=>resolve(request.result);
                    request.onerror=()=>reject(request.error);
                  });
                  const write=(key,value)=>new Promise((resolve,reject)=>{
                    const transaction=db.transaction('workspace','readwrite');
                    transaction.objectStore('workspace').put(value,key);
                    transaction.oncomplete=resolve;
                    transaction.onabort=()=>reject(transaction.error);
                  });
                  window.readSynthetic=key=>new Promise(resolve=>{
                    const request=db.transaction('workspace').objectStore('workspace').get(key);
                    request.onsuccess=()=>resolve(request.result);
                  });
                  let state={boards:[{id:'synthetic',title:'Synthetic Board',cards:[{id:'note',kind:'text',title:'Initial',body:'Initial',x:0,y:0}],connections:[]}],tabs:[],views:{}};
                  const meta=await SilverlightAuto.capture(SilverlightAuto.empty('local','test','test-account'),state);
                  meta.enabled=true;
                  const partner={...meta,device:'partner'};
                  let incoming=SilverlightAssets.clone(state);
                  const snapshots={};
                  for(const title of ['Complete','Cancel','Interrupt']){
                    incoming.boards[0].cards[0].body=title;
                    const remote=await SilverlightAuto.capture(partner,incoming);
                    snapshots[title]=await SilverlightAuto.envelope(remote,incoming);
                  }
                  window.synthetic={allowed:false,entered:0,mode:'Complete'};
                  await write('body','Initial');
                  const test=installAutoSync({
                    ready:()=>true,canSync:()=>synthetic.allowed,getState:()=>state,readSync:async()=>meta,
                    writeSync:async(workspace)=>{
                      if(workspace){await write('body',workspace.boards[0].cards[0].body);state=workspace}
                    }
                  },{
                    isManualBusy:()=>false,
                    list:async()=>[{id:synthetic.mode,createdTime:new Date().toISOString(),appProperties:{protocol:'auto-v1',dataset:'test'}}],
                    request:async(op,args)=>{
                      if(op==='session')return {connected:true,accountId:'test-account'};
                      if(op==='upload')return {id:'published'};
                      if(op==='download'){
                        synthetic.entered++;
                        await new Promise(resolve=>synthetic.release=resolve);
                        args.checkContinue();
                        return {snapshot:snapshots[args.fileId]};
                      }
                      throw Error(op);
                    }
                  });
                  await test.start();
                  document.querySelector('#driveSync').click();
                  document.querySelector('#autoSyncPanel').remove();
                  document.querySelector('#autoNow')?.remove();
                  test.decorate();
                  const receive=ArcanumBackgroundSync.onmessage;
                  ArcanumBackgroundSync.onmessage=event=>{
                    synthetic.reply=JSON.parse(event.data).status;
                    receive(event);
                  };
                  window.syntheticReady=true;
                })().catch(error=>window.syntheticError=error.message)
                """);
            await(activity, "Boolean(window.syntheticReady)", "true");
            start(activity, "Complete", 1);
            lock(activity, power);
            evaluate(activity, "synthetic.release()");
            await(activity, "document.querySelector('#driveSync').dataset.syncKind==='synced'", "true");
            evaluate(activity, "readSynthetic('body').then(body=>window.savedWhileLocked=body)");
            await(activity, "window.savedWhileLocked", "\"Complete\"");
            assertFalse("Commit happened with the display off", power.isInteractive());
            evaluate(activity, "synthetic.allowed=false");
            unlock();

            start(activity, "Cancel", 2);
            lock(activity, power);
            syncNotification(notifications).actions[0].actionIntent.send();
            await(activity, "synthetic.reply", "\"cancelled\"");
            evaluate(activity, "synthetic.allowed=false; synthetic.release()");
            await(activity, "document.querySelector('#driveSync').title.includes('Sync cancelled.')", "true");
            evaluate(activity, "readSynthetic('body').then(body=>window.afterCancel=body)");
            await(activity, "window.afterCancel", "\"Complete\"");
            unlock();

            start(activity, "Interrupt", 3);
            lock(activity, power);
            context.stopService(new Intent(context, BackgroundSyncService.class));
            await(activity, "synthetic.reply", "\"interrupted\"");
            evaluate(activity, "synthetic.allowed=false; synthetic.release()");
            await(activity, "document.querySelector('#driveSync').title.includes('Background sync was interrupted')", "true");
            evaluate(activity, "readSynthetic('body').then(body=>window.afterInterrupt=body)");
            await(activity, "window.afterInterrupt", "\"Complete\"");
        } finally {
            context.stopService(new Intent(context, BackgroundSyncService.class));
            unlock();
            instrumentation.runOnMainSync(activity::finish);
        }
    }

    private static void start(Activity activity, String mode, int count) throws Exception {
        await(activity, "document.visibilityState", "\"visible\"");
        evaluate(activity, "synthetic.mode='"+mode+"'; document.querySelector('#autoNow').click(); synthetic.allowed=true");
        await(activity, "synthetic.reply", "\"started\"");
        await(activity, "synthetic.entered === "+count, "true");
    }

    private static void lock(Activity activity, PowerManager power) throws Exception {
        shell("input keyevent KEYCODE_SLEEP");
        await(activity, "document.visibilityState", "\"hidden\"");
        assertFalse("The screen must actually be off", power.isInteractive());
    }

    private static void unlock() throws Exception {
        shell("input keyevent KEYCODE_WAKEUP");
        shell("wm dismiss-keyguard");
    }

    private static void shell(String command) throws Exception {
        var automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        try (var output = new ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command))) {
            output.readAllBytes();
        }
    }

    private static Notification syncNotification(NotificationManager manager) {
        for (var item : manager.getActiveNotifications()) {
            if ("drive-sync".equals(item.getNotification().getChannelId())) return item.getNotification();
        }
        throw new AssertionError("No ongoing sync notification");
    }

    private static void await(Activity activity, String script, String expected) throws Exception {
        long deadline = System.currentTimeMillis() + 15000;
        String actual;
        do {
            actual = evaluate(activity, script);
            if (expected.equals(actual)) return;
            Thread.sleep(100);
        } while (System.currentTimeMillis() < deadline);
        assertEquals(script+" (setup error: "+evaluate(activity,"window.syntheticError")+")", expected, actual);
    }

    private static String evaluate(Activity activity, String script) throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var value = new AtomicReference<String>();
        var result = new CountDownLatch(1);
        instrumentation.runOnMainSync(() -> {
            ViewGroup content = activity.findViewById(android.R.id.content);
            ((WebView) content.getChildAt(0)).evaluateJavascript(script, reply -> {
                value.set(reply);
                result.countDown();
            });
        });
        assertTrue(result.await(5, TimeUnit.SECONDS));
        return value.get();
    }
}
