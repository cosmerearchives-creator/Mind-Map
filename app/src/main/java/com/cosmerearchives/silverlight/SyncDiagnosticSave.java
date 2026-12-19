package com.cosmerearchives.silverlight;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Saves one bounded diagnostic report through the Android document picker.
 * The report waits in the app's cache while the picker is open, so it still gets written if Android rebuilds or
 * restarts the app before the picker returns. The saved file is read back; a file that doesn't match is removed
 * instead of being left half written.
 */
final class SyncDiagnosticSave {
    static final int CREATE = 506;
    private static final int MAX_BYTES = 512 * 1024;
    private static final String PENDING = "sync-diagnostics-pending.json";
    private final Activity activity;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private byte[] report;
    private Consumer<String> reply;
    private boolean closed;

    SyncDiagnosticSave(Activity activity) {
        this.activity = activity;
    }

    private File pending() {
        return new File(activity.getCacheDir(), PENDING);
    }

    void begin(String json, Consumer<String> response) {
        if (closed || reply != null) return;
        if (json.isEmpty() || json.length() > MAX_BYTES) {
            response.accept("invalid");
            return;
        }
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) {
            response.accept("invalid");
            return;
        }
        report = bytes;
        reply = response;
        try (OutputStream out = new FileOutputStream(pending())) {
            out.write(bytes);
        } catch (IOException ignored) {
            pending().delete(); // The in-memory copy still works unless the app restarts.
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .setType("application/json")
            .addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_TITLE, "archives-of-arcanum-sync-diagnostics.json");
        try {
            activity.startActivityForResult(intent, CREATE);
        } catch (RuntimeException error) {
            pending().delete();
            finish("picker-failed");
        }
    }

    void result(int code, Intent data) {
        Uri destination = data == null ? null : data.getData();
        byte[] bytes = report;
        report = null;
        if (bytes == null) bytes = readPending(); // The app was rebuilt while the picker was open.
        pending().delete();
        if (code == Activity.RESULT_CANCELED) {
            finish("cancelled");
            return;
        }
        if (code != Activity.RESULT_OK || destination == null || !"content".equals(destination.getScheme())) {
            finish("write-failed");
            return;
        }
        if (bytes == null) {
            discardIfEmpty(destination);
            finish("write-failed");
            return;
        }
        byte[] contents = bytes;
        if (reply != null) reply.accept("writing");
        writer.execute(() -> {
            String result = "saved";
            try {
                try (OutputStream output = activity.getContentResolver().openOutputStream(destination, "wt")) {
                    if (output == null) throw new IOException("Document provider unavailable.");
                    output.write(contents);
                    output.flush();
                }
                try (InputStream input = activity.getContentResolver().openInputStream(destination)) {
                    if (input == null || !Arrays.equals(contents, readUpTo(input, contents.length + 1))) throw new IOException("Saved report does not match.");
                }
            } catch (IOException | RuntimeException error) {
                result = "write-failed";
                try { DocumentsContract.deleteDocument(activity.getContentResolver(), destination); } catch (Exception ignored) { }
            }
            String status = result;
            activity.runOnUiThread(() -> finish(status));
        });
    }

    private static byte[] readUpTo(InputStream input, int limit) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[65536];
        int n;
        while (out.size() < limit && (n = input.read(buffer, 0, Math.min(buffer.length, limit - out.size()))) != -1) out.write(buffer, 0, n);
        return out.toByteArray();
    }

    private byte[] readPending() {
        File file = pending();
        if (!file.isFile() || file.length() == 0 || file.length() > MAX_BYTES) return null;
        try {
            return Files.readAllBytes(file.toPath());
        } catch (IOException error) {
            return null;
        }
    }

    private void discardIfEmpty(Uri created) {
        try (Cursor info = activity.getContentResolver().query(created, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (info != null && info.moveToFirst() && !info.isNull(0) && info.getLong(0) == 0)
                DocumentsContract.deleteDocument(activity.getContentResolver(), created);
        } catch (Exception ignored) { }
    }

    private void finish(String status) {
        Consumer<String> response = reply;
        reply = null;
        report = null;
        if (response != null && !closed) response.accept(status);
    }

    void close() {
        closed = true;
        reply = null;
        report = null;
        writer.shutdown();
    }
}
