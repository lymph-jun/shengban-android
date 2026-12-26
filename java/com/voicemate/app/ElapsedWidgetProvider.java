package com.voicemate.app;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.Period;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Map;

/** 桌面正计时小部件：显示“已过 X年X月X天 / X月X天”，点击进入对应正计时详情。 */
public class ElapsedWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "voicemate_elapsed_widgets";
    static final String KEY_PENDING = "elapsed_pending_widgets";
    static final String KEY_WIDGET_PREFIX = "elapsed_widget_";
    static final int PENDING_REQUEST_BASE = 1000000;
    static final String ACTION_REFRESH = "com.voicemate.app.ELAPSED_WIDGET_REFRESH";

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    static JSONArray readPending(SharedPreferences sp) {
        try { return new JSONArray(sp.getString(KEY_PENDING, "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }
    static JSONObject readConfig(SharedPreferences sp, int id) {
        try {
            String raw = sp.getString(KEY_WIDGET_PREFIX + id, null);
            return raw == null ? null : new JSONObject(raw);
        } catch (Exception e) { return null; }
    }
    static void saveConfig(SharedPreferences sp, int id, JSONObject cfg) {
        try { sp.edit().putString(KEY_WIDGET_PREFIX + id, cfg.toString()).apply(); }
        catch (Exception e) {}
    }
    static void queuePending(Context ctx, String elapsedId, String title, String startDate) {
        try {
            SharedPreferences sp = prefs(ctx);
            JSONArray arr = readPending(sp);
            JSONObject cfg = new JSONObject();
            cfg.put("elapsedId", elapsedId == null ? "" : elapsedId);
            cfg.put("title", title == null ? "正计时" : title);
            cfg.put("startDate", startDate == null ? "" : startDate);
            JSONArray next = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !cfg.optString("elapsedId").equals(o.optString("elapsedId"))) next.put(o);
            }
            next.put(cfg);
            sp.edit().putString(KEY_PENDING, next.toString()).apply();
        } catch (Exception e) {}
    }
    static void removePending(Context ctx, String elapsedId) {
        try {
            SharedPreferences sp = prefs(ctx);
            JSONArray arr = readPending(sp);
            JSONArray next = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !String.valueOf(elapsedId == null ? "" : elapsedId).equals(o.optString("elapsedId"))) next.put(o);
            }
            sp.edit().putString(KEY_PENDING, next.toString()).apply();
        } catch (Exception e) {}
    }
    static JSONObject popPending(SharedPreferences sp) {
        JSONArray arr = readPending(sp);
        if (arr.length() == 0) return null;
        JSONObject first = arr.optJSONObject(0);
        JSONArray rest = new JSONArray();
        for (int i = 1; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null) rest.put(o);
        }
        sp.edit().putString(KEY_PENDING, rest.toString()).apply();
        return first;
    }

    static String pinFromBridge(Activity activity, String elapsedId, String title, String startDate) {
        if (Build.VERSION.SDK_INT < 26) return "ERROR:系统版本不支持桌面小部件";
        try {
            final AppWidgetManager mgr = AppWidgetManager.getInstance(activity);
            if (!mgr.isRequestPinAppWidgetSupported()) {
                return "ERROR:当前桌面不支持一键添加小部件，请长按桌面空白处→小部件→声伴正计时";
            }
            final Context appCtx = activity.getApplicationContext();
            queuePending(appCtx, elapsedId, title, startDate);
            final String eid = elapsedId == null ? "" : elapsedId;
            activity.runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        AppWidgetManager m = AppWidgetManager.getInstance(appCtx);
                        ComponentName cn = new ComponentName(appCtx, ElapsedWidgetProvider.class);
                        boolean ok = m.requestPinAppWidget(cn, null, null);
                        if (!ok) removePending(appCtx, eid);
                    } catch (Exception e) {
                        removePending(appCtx, eid);
                    }
                }
            });
            return "OK";
        } catch (Exception e) {
            return "ERROR:" + e.getMessage();
        }
    }

    static LocalDate parseStartDate(String startDate) {
        try {
            if (startDate == null || startDate.length() < 10) return null;
            return LocalDate.parse(startDate.substring(0, 10));
        } catch (Exception e) { return null; }
    }

    /** 桌面显示正向累计时间：已过 X年X月X天 / 无年时 已过X月X天 */
    static String elapsedPeriodText(String startDate) {
        LocalDate start = parseStartDate(startDate);
        if (start == null) return "点击查看";
        LocalDate today = LocalDate.now();
        if (start.isAfter(today)) return "尚未开始";
        Period p = Period.between(start, today);
        int y = p.getYears(), m = p.getMonths(), d = p.getDays();
        if (y > 0) return "已过" + y + "年" + m + "月" + d + "天";
        if (m > 0) return "已过" + m + "月" + d + "天";
        return "已过" + d + "天";
    }

    static void scheduleMidnightRefresh(Context context) {
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            Intent intent = new Intent(context, ElapsedWidgetProvider.class);
            intent.setAction(ACTION_REFRESH);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(context, PENDING_REQUEST_BASE + 99999, intent, flags);
            Calendar cal = Calendar.getInstance();
            cal.set(Calendar.HOUR_OF_DAY, 0);
            cal.set(Calendar.MINUTE, 0);
            cal.set(Calendar.SECOND, 5);
            cal.set(Calendar.MILLISECOND, 0);
            cal.add(Calendar.DAY_OF_MONTH, 1);
            am.set(AlarmManager.RTC, cal.getTimeInMillis(), pi);
        } catch (Exception e) {}
    }

    static void refreshAll(Context context) {
        try {
            SharedPreferences sp = prefs(context);
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            Map<String, ?> all = sp.getAll();
            for (Map.Entry<String, ?> en : all.entrySet()) {
                String key = en.getKey();
                if (!key.startsWith(KEY_WIDGET_PREFIX)) continue;
                int id;
                try { id = Integer.parseInt(key.substring(KEY_WIDGET_PREFIX.length())); }
                catch (Exception e) { continue; }
                JSONObject cfg = readConfig(sp, id);
                if (cfg == null) continue;
                updateWidget(context, mgr, id, cfg);
            }
        } catch (Exception e) {}
    }

    static void updateWidget(Context context, AppWidgetManager mgr, int id, JSONObject cfg) {
        try {
            String title = cfg.optString("title", "正计时");
            String startDate = cfg.optString("startDate", "");
            LocalDate start = parseStartDate(startDate);
            String dateText = start != null ? ("起点 " + start.toString().replace("-", ".")) : "";
            String value;
            if (title.equals("正计时已删除")) {
                value = "已删除";
                dateText = "";
            } else if (start == null) {
                value = "点击查看";
            } else {
                value = elapsedPeriodText(startDate);
            }
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_elapsed);
            views.setTextViewText(R.id.widget_elapsed_title, title);
            views.setTextViewText(R.id.widget_elapsed_value, value);
            views.setTextViewText(R.id.widget_elapsed_date, dateText);
            Intent launch = new Intent(context, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            String eid = cfg.optString("elapsedId", "");
            if (!eid.isEmpty()) launch.putExtra("vm_open_entry", eid);
            launch.putExtra("vm_open_tab", "me");
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(context, PENDING_REQUEST_BASE + id, launch, flags);
            views.setOnClickPendingIntent(R.id.widget_elapsed_root, pi);
            mgr.updateAppWidget(id, views);
            scheduleMidnightRefresh(context);
        } catch (Exception e) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
            refreshAll(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        SharedPreferences sp = prefs(context);
        for (int id : appWidgetIds) {
            JSONObject cfg = readConfig(sp, id);
            if (cfg == null) {
                cfg = popPending(sp);
                if (cfg == null) {
                    cfg = new JSONObject();
                    try {
                        cfg.put("title", "声伴正计时");
                        cfg.put("startDate", "");
                        cfg.put("elapsedId", "");
                    } catch (Exception e) {}
                }
                saveConfig(sp, id, cfg);
            }
            updateWidget(context, appWidgetManager, id, cfg);
        }
    }

    @Override
    public void onDeleted(Context context, int[] appWidgetIds) {
        SharedPreferences sp = prefs(context);
        SharedPreferences.Editor ed = sp.edit();
        for (int id : appWidgetIds) ed.remove(KEY_WIDGET_PREFIX + id);
        ed.apply();
    }

    static boolean syncConfigs(Context context, String json) {
        try {
            JSONArray incoming = new JSONArray(json == null ? "[]" : json);
            HashMap<String, JSONObject> map = new HashMap<>();
            for (int i = 0; i < incoming.length(); i++) {
                JSONObject o = incoming.optJSONObject(i);
                if (o == null) continue;
                String eid = o.optString("id", "");
                if (!eid.isEmpty()) map.put(eid, o);
            }
            SharedPreferences sp = prefs(context);
            Map<String, ?> all = sp.getAll();
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            for (Map.Entry<String, ?> en : all.entrySet()) {
                String key = en.getKey();
                if (!key.startsWith(KEY_WIDGET_PREFIX)) continue;
                int id;
                try { id = Integer.parseInt(key.substring(KEY_WIDGET_PREFIX.length())); }
                catch (Exception e) { continue; }
                JSONObject cfg = readConfig(sp, id);
                if (cfg == null) continue;
                String eid = cfg.optString("elapsedId", "");
                if (eid.isEmpty()) continue;
                JSONObject upd = map.get(eid);
                if (upd == null) continue;
                cfg.put("title", upd.optString("title", cfg.optString("title", "正计时")));
                cfg.put("startDate", upd.optString("startDate", cfg.optString("startDate", "")));
                saveConfig(sp, id, cfg);
                updateWidget(context, mgr, id, cfg);
            }
            return true;
        } catch (Exception e) { return false; }
    }

    static void removeElapsed(Context context, String elapsedId) {
        try {
            if (elapsedId == null || elapsedId.isEmpty()) return;
            SharedPreferences sp = prefs(context);
            AppWidgetManager mgr = AppWidgetManager.getInstance(context);
            Map<String, ?> all = sp.getAll();
            for (Map.Entry<String, ?> en : all.entrySet()) {
                String key = en.getKey();
                if (!key.startsWith(KEY_WIDGET_PREFIX)) continue;
                int id;
                try { id = Integer.parseInt(key.substring(KEY_WIDGET_PREFIX.length())); }
                catch (Exception e) { continue; }
                JSONObject cfg = readConfig(sp, id);
                if (cfg == null) continue;
                if (elapsedId.equals(cfg.optString("elapsedId", ""))) {
                    cfg.put("title", "正计时已删除");
                    cfg.put("startDate", "");
                    saveConfig(sp, id, cfg);
                    updateWidget(context, mgr, id, cfg);
                }
            }
        } catch (Exception e) {}
    }
}
