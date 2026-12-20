package com.cosmerearchives.silverlight;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
@org.junit.FixMethodOrder(org.junit.runners.MethodSorters.NAME_ASCENDING)
@SdkSuppress(minSdkVersion = 29)
public class SyncDiagnosticSaveTest {
    @Test public void exportsToSelectedDocumentsAndHandlesCancellationAndWriteFailure() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        Activity activity = instrumentation.startActivitySync(new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        ContentResolver resolver = context.getContentResolver();
        String filename = "archives-of-arcanum-sync-diagnostics.json";
        Uri downloads = null, subfolder = null;
        var nextResult = new AtomicReference<Instrumentation.ActivityResult>();
        var picker = new AtomicReference<Intent>();
        // Supply document picker results deterministically and exercise real ContentResolver writes.
        var monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                if (!Intent.ACTION_CREATE_DOCUMENT.equals(intent.getAction())) return null;
                picker.set(intent);
                return nextResult.get();
            }
        };
        instrumentation.addMonitor(monitor);
        try {
            waitFor(activity, "typeof document.querySelector('#driveSync')?.onclick === 'function' && Boolean(window.ArcanumSyncDiagnostics)", "true");
            openDriveDialog(activity);
            downloads = newDocument(resolver, "Download/", filename);
            subfolder = newDocument(resolver, "Download/ArcanumTest/", filename);
            for (Uri destination : new Uri[]{downloads, subfolder}) {
                nextResult.set(new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().setData(destination)));
                clickDiagnostics(activity);
                waitFor(activity, status(), JSONObject.quote("Diagnostic report saved."));
                try (InputStream input = resolver.openInputStream(destination)) {
                    assertNotNull(input);
                    JSONObject report = new JSONObject(new String(input.readAllBytes(), StandardCharsets.UTF_8));
                    assertEquals("silverlight-sync-diagnostics-v1", report.getString("format"));
                    assertNotNull(report.getJSONArray("events"));
                    assertTrue("Android memory status is included", report.getJSONObject("android").getInt("totalMemMB") > 0);
                    assertNotNull(report.getJSONObject("android").getJSONArray("exits"));
                }
            }
            assertNotNull(picker.get());
            assertEquals(filename, picker.get().getStringExtra(Intent.EXTRA_TITLE));
            assertEquals("application/json", picker.get().getType());
            assertTrue(picker.get().hasCategory(Intent.CATEGORY_OPENABLE));

            nextResult.set(new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null));
            clickDiagnostics(activity);
            waitFor(activity, status(), JSONObject.quote("Diagnostic save cancelled."));
            nextResult.set(new Instrumentation.ActivityResult(Activity.RESULT_OK,
                new Intent().setData(Uri.parse("content://com.cosmerearchives.unavailable/document/test"))));
            clickDiagnostics(activity);
            waitFor(activity, "Boolean(("+status()+")?.startsWith('Could not save diagnostics.'))", "true");
        } finally {
            instrumentation.removeMonitor(monitor);
            if (downloads != null) resolver.delete(downloads, null, null);
            if (subfolder != null) resolver.delete(subfolder, null, null);
            instrumentation.runOnMainSync(activity::finish);
        }
    }

    @Test public void rotatingKeepsTheRunningPage() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Activity activity = instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        try {
            waitFor(activity, "document.readyState", JSONObject.quote("complete"));
            evaluate(activity, "window.rotationMarker = 'kept'");
            instrumentation.runOnMainSync(() -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE));
            Thread.sleep(2000);
            instrumentation.runOnMainSync(() -> activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
            Thread.sleep(2000);
            assertFalse("rotation must not rebuild the activity", activity.isDestroyed());
            assertEquals(JSONObject.quote("kept"), evaluate(activity, "window.rotationMarker"));
            // Leave the emulator upright before the next test starts.
            long end = System.currentTimeMillis() + 10000;
            while (activity.getResources().getConfiguration().orientation != android.content.res.Configuration.ORIENTATION_PORTRAIT && System.currentTimeMillis() < end) Thread.sleep(100);
        } finally {
            instrumentation.runOnMainSync(() -> {
                activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                activity.finish();
            });
        }
    }

    @Test public void writesTheReportWhenTheAppIsRebuiltWhileThePickerIsOpen() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        Activity activity = instrumentation.startActivitySync(new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
        ContentResolver resolver = context.getContentResolver();
        Uri destination = newDocument(resolver, "Download/ArcanumRebuild/", "archives-of-arcanum-sync-diagnostics.json");
        var monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                return Intent.ACTION_CREATE_DOCUMENT.equals(intent.getAction())
                    ? new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().setData(destination)) : null;
            }
        };
        instrumentation.addMonitor(monitor);
        try {
            // A different instance starts the save: the picker result reaches the activity's own instance, as it does
            // after Android rebuilds the activity, and that instance has to find the report in the cache.
            String report = "{\"format\":\"silverlight-sync-diagnostics-v1\",\"events\":[]}";
            instrumentation.runOnMainSync(() -> new SyncDiagnosticSave(activity).begin(report, status -> { }));
            long end = System.currentTimeMillis() + 15000;
            String saved = "";
            while (System.currentTimeMillis() < end) {
                try (InputStream input = resolver.openInputStream(destination)) {
                    saved = input == null ? "" : new String(input.readAllBytes(), StandardCharsets.UTF_8);
                } catch (java.io.FileNotFoundException notWrittenYet) {
                    saved = ""; // MediaStore creates the file on its first write.
                }
                if (report.equals(saved)) break;
                Thread.sleep(100);
            }
            assertEquals(report, saved);
            assertFalse(new java.io.File(context.getCacheDir(), "sync-diagnostics-pending.json").exists());
        } finally {
            instrumentation.removeMonitor(monitor);
            resolver.delete(destination, null, null);
            instrumentation.runOnMainSync(activity::finish);
        }
    }

    private static void clickDiagnostics(Activity activity) throws Exception {
        if (!"true".equals(evaluate(activity, "Boolean(document.querySelector('#autoDiagnostics'))"))) openDriveDialog(activity);
        evaluate(activity, "document.querySelector('#autoDiagnostics').click()");
    }

    /** Startup can still replace the first dialog, so click again until the live sync panel shows. */
    private static void openDriveDialog(Activity activity) throws Exception {
        for (int attempt = 0; attempt < 5; attempt++) {
            evaluate(activity, "document.querySelector('#driveSync').click()");
            long end = System.currentTimeMillis() + 3000;
            while (System.currentTimeMillis() < end) {
                if ("true".equals(evaluate(activity, "Boolean(document.querySelector('#autoDiagnostics'))"))) return;
                Thread.sleep(100);
            }
        }
        waitFor(activity, "Boolean(document.querySelector('#autoDiagnostics'))", "true");
    }

    private static Uri newDocument(ContentResolver resolver, String path, String filename) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, path);
        Uri result = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        assertNotNull(result);
        return result;
    }

    private static String status() {
        return "document.querySelector('#autoDiagnosticStatus')?.textContent";
    }

    private static void waitFor(Activity activity, String script, String expected) throws Exception {
        long end = System.currentTimeMillis() + 15000;
        String actual;
        do {
            actual = evaluate(activity, script);
            if (expected.equals(actual)) return;
            Thread.sleep(100);
        } while (System.currentTimeMillis() < end);
        // Say what the page showed instead, and whether it restarted, so a failure on the emulator can be read from the log.
        String page = evaluate(activity, "JSON.stringify({modal:document.querySelector('#modalRoot .modal h2')?.textContent||null,panel:!!document.querySelector('#autoSyncPanel'),library:!!document.querySelector('.libraryHead'),canvas:!!document.querySelector('#canvas'),starts:JSON.parse(localStorage.getItem('silverlight.syncDiagnostics.runs.v1')||'{}').pages?.length||0,uptime:Math.round(performance.now())})");
        assertEquals(script + " | page: " + page, expected, actual);
    }

    private static String evaluate(Activity activity, String script) throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        instrumentation.runOnMainSync(() -> {
            ViewGroup content = activity.findViewById(android.R.id.content);
            ((WebView) content.getChildAt(0)).evaluateJavascript(script, value -> {
                result.set(value);
                done.countDown();
            });
        });
        assertTrue(done.await(5, TimeUnit.SECONDS));
        return result.get();
    }
}
