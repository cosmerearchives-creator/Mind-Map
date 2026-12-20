package com.cosmerearchives.silverlight;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.view.View;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends Activity {
    private static final String RELEASES_API = "https://api.github.com/repos/cosmerearchives-creator/Mind-Map/releases/latest";
    private static final int PICK_FILE = 502;
    private static final int INSTALL_PERMISSION = 503;
    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private DownloadManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long downloadId = -1;
    private Uri readyApk;
    private DriveSync driveSync;
    private BackupFiles backupFiles;
    private SyncDiagnosticSave syncDiagnosticSave;
    private BackgroundSyncService.Session backgroundSync;
    private static final int SYNC_NOTIFICATIONS = 508;
    private Runnable startAfterNotificationPermission;
    // Live sync arms this while edits or a first sync are unsent, so leaving the app can start background sync while still in the foreground.
    private String armedSyncId;
    private JavaScriptReplyProxy armedSyncProxy;
    private ArcanumShare arcanumShare;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        arcanumShare = new ArcanumShare(this, state);
        if (state == null || !state.containsKey("arcanumToken")) arcanumShare.accept(getIntent());
        manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        webView = new WebView(this);
        // By default Android lowers the page's process as soon as the WebView is hidden, so a screen-off can freeze or
        // kill it: syncs stalled for many minutes and the canvas reloaded on every wake. Keep it at the app's own priority.
        webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        setContentView(webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        webView.setWebViewClient(new WebViewClientCompat() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // If Android still reclaims the page (for example when memory runs out), rebuild it instead of closing the app.
                // Sync resumes from its saved checkpoints.
                if (view != webView) return true;
                PageHealth.exit(MainActivity.this, detail.didCrash(), detail.rendererPriorityAtExit());
                if (view.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) view.getParent()).removeView(view);
                webView = null;
                view.destroy();
                recreate();
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if ("https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getHost()) && uri.getPath().startsWith("/assets/")) return false;
                if (req.isForMainFrame() && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                WebResourceResponse share = arcanumShare.resource(req.getUrl());
                return share != null ? share : loader.shouldInterceptRequest(req.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try { startActivityForResult(params.createIntent(), PICK_FILE); return true; }
                catch (Exception e) { fileCallback = null; cb.onReceiveValue(null); return false; }
            }
        });
        driveSync = new DriveSync(this);
        backupFiles = new BackupFiles(this);
        syncDiagnosticSave = new SyncDiagnosticSave(this);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, "ArcanumBackgroundSync", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (!mainFrame || !"https://appassets.androidplatform.net".equals(origin.toString())) return;
                    try {
                        JSONObject request = new JSONObject(message.getData());
                        String id = request.getString("id");
                        if (!id.matches("[a-f0-9-]{36}")) return;
                        String operation = request.getString("op");
                        if ("arm".equals(operation)) {
                            if (request.optBoolean("pending")) { armedSyncId = id; armedSyncProxy = proxy; }
                            else if (id.equals(armedSyncId)) { armedSyncId = null; armedSyncProxy = null; }
                        } else if ("begin".equals(operation) && backgroundSync == null && startAfterNotificationPermission == null) {
                            Runnable begin = () -> startBackgroundSync(id, proxy);
                            if (Build.VERSION.SDK_INT >= 33
                                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                                && !getPreferences(MODE_PRIVATE).getBoolean("syncNotificationAsked", false)
                                && !request.optBoolean("quiet")) {
                                startAfterNotificationPermission = begin;
                                getPreferences(MODE_PRIVATE).edit().putBoolean("syncNotificationAsked", true).apply();
                                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, SYNC_NOTIFICATIONS);
                            } else begin.run();
                        } else if (backgroundSync != null && backgroundSync.matches(id)) {
                            if ("progress".equals(operation)) backgroundSync.progress(request.optString("stage"));
                            if ("finish".equals(operation)) {
                                backgroundSync.finish();
                                backgroundSync = null;
                            }
                        }
                    } catch (Exception ignored) { /* Ignore invalid bridge messages. */ }
                });
            WebViewCompat.addWebMessageListener(webView, "ArcanumSyncDiagnostics", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (!mainFrame || !"https://appassets.androidplatform.net".equals(origin.toString())) return;
                    String report = message.getData();
                    if ("native-status".equals(report)) {
                        try { proxy.postMessage("native-status:" + PageHealth.status(this)); } catch (RuntimeException ignored) { }
                        return;
                    }
                    if (report != null) syncDiagnosticSave.begin(report, status -> {
                        try { proxy.postMessage(status); } catch (RuntimeException ignored) { /* WebView may have closed. */ }
                    });
                });
            WebViewCompat.addWebMessageListener(webView, "ArcanumShare", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (mainFrame && "https".equals(origin.getScheme()) && "appassets.androidplatform.net".equals(origin.getHost()) && (origin.getPort() == -1 || origin.getPort() == 443)) arcanumShare.receive(message.getData(), proxy);
                });
            WebViewCompat.addWebMessageListener(webView, "ArcanumBackup", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (mainFrame && "https".equals(origin.getScheme()) && "appassets.androidplatform.net".equals(origin.getHost()) && (origin.getPort() == -1 || origin.getPort() == 443)) backupFiles.receive(message.getData(), proxy);
                });
            WebViewCompat.addWebMessageListener(webView, "SilverlightClipboard", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (mainFrame && "https".equals(origin.getScheme()) && "appassets.androidplatform.net".equals(origin.getHost()) && (origin.getPort() == -1 || origin.getPort() == 443)) ClipboardBridge.read(this, message.getData(), proxy);
                });
            WebViewCompat.addWebMessageListener(webView, "SilverlightNative", java.util.Collections.singleton("https://appassets.androidplatform.net"),
                (view, message, origin, mainFrame, proxy) -> {
                    if (mainFrame && "https".equals(origin.getScheme()) && "appassets.androidplatform.net".equals(origin.getHost()) && (origin.getPort() == -1 || origin.getPort() == 443)) driveSync.receive(message.getData(), proxy);
                });
        }
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
        checkUpdates();
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); arcanumShare.accept(intent); }
    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); arcanumShare.save(state); }

    private void checkUpdates() {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(RELEASES_API).openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(12000);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "Silverlight-Android");
                if (conn.getResponseCode() != 200) return;
                byte[] bytes = conn.getInputStream().readAllBytes();
                JSONObject release = new JSONObject(new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
                String tag = release.optString("tag_name", "");
                if (!tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+") || release.optBoolean("prerelease") || release.optBoolean("draft")) return;
                String[] parts = tag.substring(1).split("\\.");
                long major = Long.parseLong(parts[0]), minor = Long.parseLong(parts[1]), patch = Long.parseLong(parts[2]);
                if (minor > 99 || patch > 99999 || major > 100) return;
                long installed = Build.VERSION.SDK_INT >= 28
                    ? getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode()
                    : getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
                long candidate = major * 10000000L + minor * 100000L + patch;
                if (candidate <= installed) return;
                JSONArray assets = release.optJSONArray("assets");
                String link = updateAssetUrl(assets);
                if (link == null) return;
                    runOnUiThread(() -> new AlertDialog.Builder(this)
                        .setTitle("Archives of Arcanum update available")
                        .setMessage("Version " + tag + " is available. Download and install it? Android will ask you to confirm installation.")
                        .setNegativeButton("Later", null)
                        .setPositiveButton("Download", (d,w) -> downloadUpdate(link, tag))
                        .show());
            } catch (Exception ignored) { /* Offline: simply skip this launch's check. */ }
            finally { if (conn != null) conn.disconnect(); }
        }).start();
    }

    static String updateAssetUrl(JSONArray assets) {
        if (assets == null) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset == null || !"Archives-of-Arcanum.apk".equals(asset.optString("name"))) continue;
            String link = asset.optString("browser_download_url", "");
            if (link.startsWith("https://github.com/cosmerearchives-creator/Mind-Map/releases/download/")) return link;
        }
        return null;
    }

    private void downloadUpdate(String link, String tag) {
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(link))
                .setTitle("Archives of Arcanum " + tag)
                .setDescription("Android app update")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "Archives-of-Arcanum-" + tag + ".apk");
            downloadId = manager.enqueue(request);
            pollDownload(0);
        } catch (Exception e) { alert("Download could not be started. You can download the APK from GitHub Releases."); }
    }

    private void pollDownload(int attempts) {
        if (attempts > 1200 || downloadId < 0) return;
        handler.postDelayed(() -> {
            DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
            try (Cursor c = manager.query(query)) {
                if (c != null && c.moveToFirst()) {
                    int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                    if (status == DownloadManager.STATUS_SUCCESSFUL) {
                        readyApk = manager.getUriForDownloadedFile(downloadId);
                        if (readyApk != null) openInstaller();
                        return;
                    }
                    if (status == DownloadManager.STATUS_FAILED) { alert("Update download failed. Try GitHub Releases."); return; }
                }
            } catch (Exception e) { return; }
            pollDownload(attempts + 1);
        }, 1500);
    }

    private void openInstaller() {
        if (readyApk == null) return;
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(this)
                .setTitle("Allow Archives of Arcanum updates")
                .setMessage("Android requires permission to install APKs from this app. You can enable it for Archives of Arcanum in system settings.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Open settings", (d,w) -> startActivityForResult(
                    new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())), INSTALL_PERMISSION))
                .show();
            return;
        }
        try {
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(readyApk, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
        } catch (Exception e) {
            alert("Android could not open the package installer. Download the APK manually from GitHub Releases.");
        }
    }

    private void alert(String message) {
        new AlertDialog.Builder(this).setTitle("Archives of Arcanum updater").setMessage(message).setPositiveButton("OK", null).show();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == BackupFiles.CREATE) { backupFiles.result(resultCode, data); }
        else if (requestCode == SyncDiagnosticSave.CREATE) { syncDiagnosticSave.result(resultCode, data); }
        else if (requestCode == DriveSync.AUTHORIZE) {
            driveSync.authorizationResult(resultCode, data);
        } else if (requestCode == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
        } else if (requestCode == INSTALL_PERMISSION && (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls())) {
            openInstaller();
        }
    }
    @Override public void onBackPressed() {
        if (webView == null) { super.onBackPressed(); return; }
        webView.evaluateJavascript("Boolean(window.silverlightBack && window.silverlightBack())", result -> {
            if (!"true".equals(result)) {
                if (webView != null && webView.canGoBack()) webView.goBack();
                else MainActivity.super.onBackPressed();
            }
        });
    }
    private void startBackgroundSync(String id, JavaScriptReplyProxy proxy) {
        backgroundSync = BackgroundSyncService.begin(this, id, status -> {
            if ("interrupted".equals(status)) backgroundSync = null;
            try { proxy.postMessage(new JSONObject().put("id", id).put("status", status).toString()); }
            catch (Exception ignored) { /* The WebView may have closed. */ }
        });
    }
    @Override protected void onPause() {
        if (backupFiles != null) backupFiles.pause();
        // Start while the activity is still in the foreground: Android 12+ refuses foreground services started later from the background.
        if (armedSyncId != null && backgroundSync == null && startAfterNotificationPermission == null) {
            String id = armedSyncId;
            JavaScriptReplyProxy proxy = armedSyncProxy;
            armedSyncId = null;
            armedSyncProxy = null;
            startBackgroundSync(id, proxy);
        }
        super.onPause();
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == SYNC_NOTIFICATIONS && startAfterNotificationPermission != null) {
            Runnable begin = startAfterNotificationPermission;
            startAfterNotificationPermission = null;
            begin.run();
        }
    }
    @Override protected void onResume() {
        super.onResume();
        if (webView != null) webView.evaluateJavascript("window.dispatchEvent(new Event('silverlight-resume'))", null);
    }
    @Override public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        PageHealth.trim(this, level);
    }
    @Override protected void onDestroy() {
        startAfterNotificationPermission = null;
        if (backgroundSync != null) backgroundSync.finish();
        if (backupFiles != null) backupFiles.close();
        if (syncDiagnosticSave != null) syncDiagnosticSave.close();
        if (driveSync != null) driveSync.close();
        // Release the page with the activity. Otherwise a rebuilt activity runs a second copy of the app beside the old one until it is collected.
        if (webView != null) {
            if (webView.getParent() instanceof android.view.ViewGroup) ((android.view.ViewGroup) webView.getParent()).removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
