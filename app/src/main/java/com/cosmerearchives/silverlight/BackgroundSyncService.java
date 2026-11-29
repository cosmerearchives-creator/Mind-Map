package com.cosmerearchives.silverlight;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import java.util.function.Consumer;

/** Keeps one explicitly requested sync running while its workspace WebView is attached. */
public final class BackgroundSyncService extends Service {
    private static final String CHANNEL = "drive-sync";
    private static final int NOTIFICATION = 507;
    private static final long MAX_DURATION_MS = 2 * 60 * 60 * 1000L;
    private static Session session;

    static final class Session {
        private final String id;
        private final Consumer<String> reply;
        private BackgroundSyncService service;
        private boolean cancelled;

        private Session(String id, Consumer<String> reply) {
            this.id = id;
            this.reply = reply;
        }

        void progress(String stage) {
            if (service == null || cancelled) return;
            String text = switch (stage) {
                case "download", "receiving" -> "Receiving data from Google Drive";
                case "downloading", "verify" -> "Checking downloaded parts";
                case "merge", "projection", "observed" -> "Combining changes";
                case "saving" -> "Saving changes on this device";
                case "uploading" -> "Sending changes to Google Drive";
                default -> "Checking for changes";
            };
            service.update(text, true);
        }

        void finish() {
            if (session != this) return;
            session = null;
            if (service != null) service.stop();
        }

        boolean matches(String requestId) { return id.equals(requestId); }
    }

    static Session begin(Context context, String id, Consumer<String> reply) {
        if (session != null) {
            reply.accept("unavailable");
            return null;
        }
        Session next = new Session(id, reply);
        session = next;
        try {
            context.startForegroundService(new Intent(context, BackgroundSyncService.class).putExtra("id", id));
            return next;
        } catch (RuntimeException error) {
            next.finish();
            reply.accept("unavailable");
            return null;
        }
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable expire = this::interrupt;
    private PowerManager.WakeLock wakeLock;
    private String notificationText;
    private Session running;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (session == null || intent == null || !session.id.equals(intent.getStringExtra("id"))) {
            if (running == null) {
                if (intent != null && !"cancel".equals(intent.getAction())) {
                    createChannel();
                    startForeground(NOTIFICATION, notification("Sync ended", false));
                    stopForeground(STOP_FOREGROUND_REMOVE);
                }
                stopSelf(startId);
            }
            return START_NOT_STICKY;
        }
        if ("cancel".equals(intent.getAction())) {
            if (running != null && !running.cancelled) {
                running.cancelled = true;
                update("Stopping at a safe point…", false);
                running.reply.accept("cancelled");
            }
            return START_NOT_STICKY;
        }
        running = session;
        running.service = this;
        try {
            createChannel();
            notificationText = "Checking for changes";
            startForeground(NOTIFICATION, notification(notificationText, true));
            wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Arcanum:DriveSync");
            wakeLock.acquire(MAX_DURATION_MS + 60000);
            handler.postDelayed(expire, MAX_DURATION_MS);
            running.reply.accept("started");
        } catch (RuntimeException error) {
            interrupt();
        }
        return START_NOT_STICKY;
    }

    private void createChannel() {
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Google Drive sync", NotificationManager.IMPORTANCE_LOW));
    }

    private Notification notification(String text, boolean cancellable) {
        PendingIntent open = PendingIntent.getActivity(this, 0,
            getPackageManager().getLaunchIntentForPackage(getPackageName()),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync).setOnlyAlertOnce(true)
            .setContentTitle("Archives of Arcanum sync").setContentText(text)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open)
            .setOngoing(true).setProgress(0, 0, true);
        if (cancellable) {
            Intent cancel = new Intent(this, BackgroundSyncService.class).setAction("cancel")
                .setData(android.net.Uri.parse("arcanum-sync:" + running.id)).putExtra("id", running.id);
            PendingIntent action = PendingIntent.getService(this, 0, cancel, PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(new Notification.Action.Builder(null, "Cancel", action).build());
        }
        return builder.build();
    }

    private void update(String text, boolean cancellable) {
        if (text.equals(notificationText)) return;
        notificationText = text;
        getSystemService(NotificationManager.class).notify(NOTIFICATION, notification(text, cancellable));
    }

    private void interrupt() {
        if (running != null && session == running) {
            Session interrupted = running;
            interrupted.finish();
            interrupted.reply.accept("interrupted");
        } else stop();
    }

    private void stop() {
        handler.removeCallbacks(expire);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override public void onTimeout(int startId, int fgsType) { interrupt(); }

    @Override public void onDestroy() {
        handler.removeCallbacks(expire);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (running != null && session == running) {
            session = null;
            running.reply.accept("interrupted");
        }
        super.onDestroy();
    }
}
