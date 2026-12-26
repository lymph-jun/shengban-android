package com.voicemate.app;

import android.app.Activity;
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
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Map;

/** 桌面倒计时小部件：显示倒计时标题与剩余天数；每条倒计时可通过 JS 桥请求添加到桌面。 */
public class CountdownWidgetProvider extends AppWidgetProvider {
    static final String PREFS = "voicemate_countdown_widgets";
    static final String KEY_PENDING = "pending_widgets";
    static final String ACTION_PINNED = "com.voicemate.app.COUNTDOWN_WIDGET_PINNED";
    static final String EXTRA_CFG = "vm_widget_cfg";
    static final long PENDING_TTL_MS = 2 * 60 * 1000L;
    static final String KEY_WIDGET_PREFIX = "widget_";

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

    /** 只保留最后一次添加请求：系统弹窗点取消没有回调，不能排队 */
    static JSONObject savePending(Context ctx, String countdownId, String title, String targetDate, String datesJson) {
        JSONObject cfg = new JSONObject();
        try {
            cfg.put("countdownId", countdownId == null ? "" : countdownId);
            cfg.put("title", title == null ? "倒计时" : title);
            cfg.put("targetDate", targetDate == null ? "" : targetDate);
            try { cfg.put("dates", new JSONArray(datesJson == null ? "[]" : datesJson)); } catch (Exception e) {}
            cfg.put("requestedAt", System.currentTimeMillis());
            prefs(ctx).edit().putString(KEY_PENDING, new JSONArray().put(cfg).toString()).apply();
        } catch (Exception e) {}
        return cfg;
    }

    static void removePending(Context ctx, String countdownId) {
        try {
            SharedPreferences sp = prefs(ctx);
            JSONArray arr = readPending(sp);
            JSONArray next = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !String.valueOf(countdownId == null ? "" : countdownId).equals(o.optString("countdownId"))) next.put(o);
            }
            sp.edit().putString(KEY_PENDING, next.toString()).apply();
        } catch (Exception e) {}
    }

    /** 仅兜底（桌面未触发成功回调时）：过期请求丢弃 */
    static JSONObject popPending(SharedPreferences sp) {
        JSONArray arr = readPending(sp);
        if (arr.length() == 0) return null;
        JSONObject last = arr.optJSONObject(arr.length() - 1);
        sp.edit().remove(KEY_PENDING).apply();
        if (last == null) return null;
        long age = System.currentTimeMillis() - last.optLong("requestedAt", 0);
        return (age >= 0 && age <= PENDING_TTL_MS) ? last : null;
    }

    static String pinFromBridge(Activity activity, String countdownId, String title, String targetDate, String datesJson) {
        if (Build.VERSION.SDK_INT < 26) return "ERROR:系统版本不支持桌面小部件";
        try {
            final AppWidgetManager mgr = AppWidgetManager.getInstance(activity);
            if (!mgr.isRequestPinAppWidgetSupported()) {
                return "ERROR:当前桌面不支持一键添加小部件，请长按桌面空白处→小部件→声伴倒计时";
            }
            final Context appCtx = activity.getApplicationContext();
            final JSONObject request = savePending(appCtx, countdownId, title, targetDate, datesJson);
            final String cid = countdownId == null ? "" : countdownId;
            activity.runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        AppWidgetManager m = AppWidgetManager.getInstance(appCtx);
                        ComponentName cn = new ComponentName(appCtx, CountdownWidgetProvider.class);
                        Intent done = new Intent(appCtx, CountdownWidgetProvider.class);
                        done.setAction(ACTION_PINNED);
                        done.putExtra(EXTRA_CFG, request.toString());
                        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                        // 系统需要写入 EXTRA_APPWIDGET_ID，API 31+ 必须为 mutable（FLAG_MUTABLE）
                        if (Build.VERSION.SDK_INT >= 31) piFlags |= 0x02000000;
                        PendingIntent callback = PendingIntent.getBroadcast(appCtx,
                                (int) (System.currentTimeMillis() & 0x7fffffff), done, piFlags);
                        boolean ok = m.requestPinAppWidget(cn, null, callback);
                        if (!ok) removePending(appCtx, cid);
                    } catch (Exception e) {
                        removePending(appCtx, cid);
                    }
                }
            });
            return "OK";
        } catch (Exception e) {
            return "ERROR:" + e.getMessage();
        }
    }

    static int daysFromToday(String targetDate) {
        try {
            if (targetDate == null || targetDate.length() < 10) return Integer.MIN_VALUE;
            LocalDate target = LocalDate.parse(targetDate.substring(0, 10));
            return (int) ChronoUnit.DAYS.between(LocalDate.now(), target);
        } catch (Exception e) { return Integer.MIN_VALUE; }
    }

    /** 重复倒计时取预计算日期中第一个不早于今天的；否则用 targetDate */
    static String effectiveTarget(JSONObject cfg) {
        JSONArray dates = cfg.optJSONArray("dates");
        if (dates != null) {
            for (int i = 0; i < dates.length(); i++) {
                String d = dates.optString(i, "");
                if (daysFromToday(d) >= 0) return d;
            }
        }
        return cfg.optString("targetDate", "");
    }

    /** 数字保持大号，单位缩小 */
    static CharSequence shrinkUnits(String text) {
        android.text.SpannableString s = new android.text.SpannableString(text);
        if (text.length() > 0 && Character.isDigit(text.charAt(0))) {
            for (int i = 0; i < text.length(); i++) {
                if (!Character.isDigit(text.charAt(i))) {
                    s.setSpan(new android.text.style.RelativeSizeSpan(0.45f), i, i + 1, 0);
                }
            }
        }
        return s;
    }

    static void updateWidget(Context context, AppWidgetManager mgr, int id, JSONObject cfg) {
        try {
            String title = cfg.optString("title", "倒计时");
            String target = effectiveTarget(cfg);
            int days = daysFromToday(target);
            String daysText;
            if (title.equals("倒计时已删除")) daysText = "已删除";
            else if (days == Integer.MIN_VALUE) daysText = "点击查看";
            else if (days > 0) daysText = days + " 天";
            else if (days == 0) daysText = "就是今天";
            else daysText = "已到期";
            String dateText = target.length() >= 10 ? target.substring(0, 10).replace("-", ".") : "";
            if (days > 0 && !title.equals("倒计时已删除")) dateText = "还有 · " + dateText;
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_countdown);
            views.setTextViewText(R.id.widget_title, title);
            views.setTextViewText(R.id.widget_days, shrinkUnits(daysText));
            views.setTextViewText(R.id.widget_date, dateText);
            Intent launch = new Intent(context, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(context, id, launch, flags);
            views.setOnClickPendingIntent(R.id.widget_root, pi);
            mgr.updateAppWidget(id, views);
        } catch (Exception e) {}
    }

    /** 用户在系统弹窗确认后：按实际 widgetId 绑定本次请求的内容 */
    static void bindPinned(Context context, Intent intent) {
        try {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            String raw = intent.getStringExtra(EXTRA_CFG);
            if (id == AppWidgetManager.INVALID_APPWIDGET_ID || raw == null) return;
            JSONObject cfg = new JSONObject(raw);
            SharedPreferences sp = prefs(context);
            saveConfig(sp, id, cfg);
            sp.edit().remove(KEY_PENDING).apply();
            updateWidget(context, AppWidgetManager.getInstance(context), id, cfg);
        } catch (Exception e) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_PINNED.equals(intent.getAction())) {
            bindPinned(context, intent);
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
                        cfg.put("title", "声伴倒计时");
                        cfg.put("targetDate", "");
                        cfg.put("countdownId", "");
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
                String cid = o.optString("id", "");
                if (!cid.isEmpty()) map.put(cid, o);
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
                String cid = cfg.optString("countdownId", "");
                if (cid.isEmpty()) continue;
                JSONObject upd = map.get(cid);
                if (upd == null) continue;
                cfg.put("title", upd.optString("title", cfg.optString("title", "倒计时")));
                cfg.put("targetDate", upd.optString("targetDate", cfg.optString("targetDate", "")));
                JSONArray dates = upd.optJSONArray("dates");
                if (dates != null) cfg.put("dates", dates);
                saveConfig(sp, id, cfg);
                updateWidget(context, mgr, id, cfg);
            }
            return true;
        } catch (Exception e) { return false; }
    }

    static void removeCountdown(Context context, String countdownId) {
        try {
            if (countdownId == null || countdownId.isEmpty()) return;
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
                if (countdownId.equals(cfg.optString("countdownId", ""))) {
                    cfg.put("title", "倒计时已删除");
                    cfg.put("targetDate", "");
                    cfg.remove("dates");
                    saveConfig(sp, id, cfg);
                    updateWidget(context, mgr, id, cfg);
                }
            }
        } catch (Exception e) {}
    }
}
