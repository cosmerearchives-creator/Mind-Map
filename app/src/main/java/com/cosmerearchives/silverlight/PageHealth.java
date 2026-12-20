package com.cosmerearchives.silverlight;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** A short, numbers-only record of why the page stopped and of Android's memory warnings, for the sync diagnostics report. */
final class PageHealth {
    private static final String PREFS = "page-health";
    private static final int KEEP = 10;

    private PageHealth() { }

    static void exit(Context context, boolean crashed, int priority) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            ActivityManager.MemoryInfo memory = memory(context);
            JSONObject entry = new JSONObject().put("at", System.currentTimeMillis()).put("crashed", crashed).put("priority", priority)
                .put("lastTrim", prefs.getInt("lastTrim", 0)).put("lastTrimAt", prefs.getLong("lastTrimAt", 0));
            if (memory != null) entry.put("availMemMB", memory.availMem >> 20).put("lowMemory", memory.lowMemory);
            append(prefs, "exits", entry);
        } catch (Exception ignored) { }
    }

    static void trim(Context context, int level) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            prefs.edit().putInt("lastTrim", level).putLong("lastTrimAt", now).apply();
            ActivityManager.MemoryInfo memory = memory(context);
            JSONObject entry = new JSONObject().put("at", now).put("level", level);
            if (memory != null) entry.put("availMemMB", memory.availMem >> 20);
            append(prefs, "trims", entry);
        } catch (Exception ignored) { }
    }

    static String status(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONObject out = new JSONObject()
                .put("exits", new JSONArray(prefs.getString("exits", "[]")))
                .put("trims", new JSONArray(prefs.getString("trims", "[]")));
            ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo memory = memory(context);
            if (memory != null) out.put("totalMemMB", memory.totalMem >> 20).put("availMemMB", memory.availMem >> 20)
                .put("thresholdMB", memory.threshold >> 20).put("lowMemory", memory.lowMemory);
            if (manager != null) out.put("memoryClassMB", manager.getMemoryClass()).put("largeMemoryClassMB", manager.getLargeMemoryClass());
            return out.toString();
        } catch (Exception error) {
            return "{}";
        }
    }

    private static ActivityManager.MemoryInfo memory(Context context) {
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) return null;
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        manager.getMemoryInfo(info);
        return info;
    }

    private static void append(SharedPreferences prefs, String key, JSONObject entry) throws Exception {
        JSONArray old = new JSONArray(prefs.getString(key, "[]")), next = new JSONArray();
        for (int i = Math.max(0, old.length() - (KEEP - 1)); i < old.length(); i++) next.put(old.get(i));
        next.put(entry);
        prefs.edit().putString(key, next.toString()).commit(); // commit: the page is being rebuilt right after.
    }
}
