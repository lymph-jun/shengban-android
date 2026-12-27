package com.voicemate.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final int REQ_MIC = 1001;
    private static final int REQ_FILE = 1002;
    private static final int REQ_IMPORT_SPREADSHEET = 1003;
    private static final int REQ_EXPORT_SPREADSHEET = 1004;

    private WebView webView;
    private PermissionRequest pendingMicRequest;
    private ValueCallback<Uri[]> pendingFileCallback;
    private String pendingExportRows = null;
    private String pendingExportName = null;
    private String pendingOpenEntryId = null;
    private FrameLayout rootView = null;

    void applyThemeBars(boolean light) {
        int bg = Color.parseColor(light ? "#f4f5f9" : "#0b0d12");
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(bg);
        if (webView != null) webView.setBackgroundColor(bg);
        if (rootView != null) rootView.setBackgroundColor(bg);
        android.view.View decor = getWindow().getDecorView();
        int lightFlags = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        int vis = decor.getSystemUiVisibility();
        decor.setSystemUiVisibility(light ? (vis | lightFlags) : (vis & ~lightFlags));
        getSharedPreferences("vm_ui", MODE_PRIVATE).edit().putBoolean("light", light).apply();
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (webView != null) webView.evaluateJavascript("window.VoiceTheme && window.VoiceTheme.apply()", null);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try { pendingOpenEntryId = getIntent().getStringExtra("vm_open_entry"); } catch (Exception e) {}

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b0d12"));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b0d12"));
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        rootView = root;
        // 启动时先按上次主题着色，避免闪一下深色
        applyThemeBars(getSharedPreferences("vm_ui", MODE_PRIVATE).getBoolean("light", false));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        // 只在调试构建开启远程调试，正式包关闭
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        webView.addJavascriptInterface(new BackupBridge(this), "VoiceMateNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrl(request.getUrl().toString());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                openPendingEntryIfNeeded();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        boolean wantsAudio = false;
                        for (String r : request.getResources()) {
                            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsAudio = true;
                        }
                        if (!wantsAudio) {
                            request.deny();
                            return;
                        }
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                        } else {
                            if (pendingMicRequest != null) {
                                try { pendingMicRequest.deny(); } catch (Exception e) {}
                            }
                            pendingMicRequest = request;
                            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                        }
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                if (pendingFileCallback != null) {
                    try { pendingFileCallback.onReceiveValue(null); } catch (Exception e) {}
                }
                pendingFileCallback = filePathCallback;
                boolean imagesOnly = params != null && params.getAcceptTypes() != null
                        && params.getAcceptTypes().length == 1 && "image/*".equals(params.getAcceptTypes()[0]);
                Intent intent = new Intent(imagesOnly ? Intent.ACTION_GET_CONTENT : Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(imagesOnly ? "image/*" : "*/*");
                // 允许选择音频/视频/图片/JSON 备份文件；由网页侧按 accept/后缀再次校验
                try {
                    startActivityForResult(intent, REQ_FILE);
                } catch (Exception e) {
                    pendingFileCallback = null;
                    if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        webView.loadUrl("file:///android_asset/index.html");
    }

    /** 本地备份导出桥：把完整备份 JSON 写到本机 Downloads/VoiceMate-backups（不联网、不写入仓库） */
    private static class BackupBridge {
        private final Context ctx;
        BackupBridge(Context c) { this.ctx = c; }

        @JavascriptInterface
        public boolean getSystemDark() {
            int night = ctx.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
            return night == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface
        public void setThemeBars(final boolean light) {
            final MainActivity a = (MainActivity) ctx;
            a.runOnUiThread(new Runnable() {
                @Override
                public void run() { a.applyThemeBars(light); }
            });
        }

        @JavascriptInterface
        public String pinCountdownWidget(String countdownId, String title, String targetDate, String datesJson) {
            try {
                return CountdownWidgetProvider.pinFromBridge((Activity) ctx, countdownId, title, targetDate, datesJson);
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String syncCountdownWidgets(String json) {
            try {
                return CountdownWidgetProvider.syncConfigs(ctx, json) ? "OK" : "ERROR:同步失败";
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String removeCountdownWidget(String countdownId) {
            try {
                CountdownWidgetProvider.removeCountdown(ctx, countdownId);
                return "OK";
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String pinElapsedWidget(String elapsedId, String title, String startDate) {
            try {
                return ElapsedWidgetProvider.pinFromBridge((Activity) ctx, elapsedId, title, startDate);
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String syncElapsedWidgets(String json) {
            try {
                return ElapsedWidgetProvider.syncConfigs(ctx, json) ? "OK" : "ERROR:同步失败";
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String removeElapsedWidget(String elapsedId) {
            try {
                ElapsedWidgetProvider.removeElapsed(ctx, elapsedId);
                return "OK";
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String pickSpreadsheet() {
            try {
                return ((MainActivity) ctx).startSpreadsheetImport();
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String exportSpreadsheet(String filename, String rowsJson) {
            try {
                return ((MainActivity) ctx).startSpreadsheetExport(filename, rowsJson);
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public void finishApp() {
            try {
                final Activity act = (Activity) ctx;
                act.runOnUiThread(new Runnable() {
                    @Override public void run() { act.finish(); }
                });
            } catch (Exception e) {}
        }

        @JavascriptInterface
        public String saveBackup(String filename, String content) {
            try {
                String safe = String.valueOf(filename == null ? "VoiceMate-backup.json" : filename).replaceAll("[^A-Za-z0-9._-]", "_");
                if (!safe.endsWith(".json")) safe += ".json";
                if (!safe.startsWith("VoiceMate")) safe = "VoiceMate-" + safe;
                byte[] bytes = (content == null ? "" : content).getBytes(StandardCharsets.UTF_8);
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentResolver cr = ctx.getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/VoiceMate-backups");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "ERROR:无法在下载目录创建备份文件";
                    OutputStream os = null;
                    try {
                        os = cr.openOutputStream(uri);
                        if (os == null) throw new IllegalStateException("openOutputStream returned null");
                        os.write(bytes);
                        os.flush();
                    } catch (Exception ex) {
                        try { cr.delete(uri, null, null); } catch (Exception ignore) {}
                        return "ERROR:" + ex.getMessage();
                    } finally {
                        try { if (os != null) os.close(); } catch (Exception ignore) {}
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    cr.update(uri, done, null, null);
                    return "OK:Download/VoiceMate-backups/" + safe;
                } else {
                    File base = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (base == null) base = ctx.getFilesDir();
                    File dir = new File(base, "VoiceMate-backups");
                    if (!dir.exists() && !dir.mkdirs()) return "ERROR:无法创建备份目录";
                    File out = new File(dir, safe);
                    FileOutputStream fos = new FileOutputStream(out);
                    try { fos.write(bytes); fos.flush(); } finally { try { fos.close(); } catch (Exception ignore) {} }
                    return "OK:" + out.getAbsolutePath();
                }
            } catch (Exception e) {
                return "ERROR:" + e.getMessage();
            }
        }
    }

    private boolean handleUrl(String url) {
        if (url == null) return false;
        if (url.startsWith("file:///android_asset/")) return false;
        if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("mailto:")) {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {}
            return true;
        }
        return true;
    }

    private void releaseWebMedia() {
        if (webView != null) {
            try {
                webView.evaluateJavascript("(function(){try{if(window.__vmReleaseMedia)window.__vmReleaseMedia();}catch(e){}})();", null);
            } catch (Exception e) {}
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (webView != null) {
            try { webView.onResume(); } catch (Exception e) {}
        }
    }

    @Override
    protected void onStop() {
        releaseWebMedia();
        if (webView != null) {
            try { webView.onPause(); } catch (Exception e) {}
        }
        super.onStop();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MIC && pendingMicRequest != null) {
            PermissionRequest req = pendingMicRequest;
            pendingMicRequest = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                req.deny();
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE && pendingFileCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            ValueCallback<Uri[]> cb = pendingFileCallback;
            pendingFileCallback = null;
            cb.onReceiveValue(results);
        } else if (requestCode == REQ_IMPORT_SPREADSHEET) {
            final Uri uri = (resultCode == Activity.RESULT_OK && data != null) ? data.getData() : null;
            if (uri == null) {
                try {
                    JSONObject payload = new JSONObject();
                    payload.put("ok", false);
                    payload.put("cancelled", true);
                    payload.put("error", "未选择文件");
                    callSpreadsheetCallback("onImportResult", payload);
                } catch (Exception e) {}
                return;
            }
            new Thread(new Runnable() {
                @Override public void run() {
                    JSONObject payload = new JSONObject();
                    try {
                        String name = queryDisplayName(uri);
                        byte[] bytes = readUriBytes(uri);
                        String rowsJson = SpreadsheetParser.parseToJson(bytes, name);
                        payload.put("ok", true);
                        payload.put("name", name);
                        payload.put("rows", new JSONArray(rowsJson));
                    } catch (Exception e) {
                        try {
                            payload.put("ok", false);
                            payload.put("error", "解析失败：" + ((e.getMessage() == null) ? "无法读取表格" : e.getMessage()));
                        } catch (Exception ignore) {}
                    }
                    callSpreadsheetCallback("onImportResult", payload);
                }
            }).start();
        } else if (requestCode == REQ_EXPORT_SPREADSHEET) {
            final Uri uri = (resultCode == Activity.RESULT_OK && data != null) ? data.getData() : null;
            final String rowsJson = pendingExportRows;
            final String fname = pendingExportName;
            pendingExportRows = null;
            pendingExportName = null;
            if (uri == null || rowsJson == null) {
                try {
                    JSONObject payload = new JSONObject();
                    payload.put("ok", false);
                    payload.put("cancelled", uri == null);
                    payload.put("error", uri == null ? "已取消保存" : "没有可导出的数据");
                    callSpreadsheetCallback("onExportResult", payload);
                } catch (Exception e) {}
                return;
            }
            new Thread(new Runnable() {
                @Override public void run() {
                    JSONObject payload = new JSONObject();
                    try {
                        JSONArray rows = new JSONArray(rowsJson);
                        byte[] xlsx = SpreadsheetParser.writeXlsx(rows);
                        OutputStream os = MainActivity.this.getContentResolver().openOutputStream(uri);
                        if (os == null) throw new Exception("无法写入目标文件");
                        try { os.write(xlsx); os.flush(); } finally { try { os.close(); } catch (Exception ignore) {} }
                        payload.put("ok", true);
                        payload.put("filename", fname == null ? "VoiceMate-timeline.xlsx" : fname);
                        payload.put("rows", rows.length());
                    } catch (Exception e) {
                        try {
                            payload.put("ok", false);
                            payload.put("error", "导出失败：" + ((e.getMessage() == null) ? "无法写入文件" : e.getMessage()));
                        } catch (Exception ignore) {}
                    }
                    callSpreadsheetCallback("onExportResult", payload);
                }
            }).start();
        }
    }

    private String startSpreadsheetImport() {
        if (webView == null) return "ERROR:网页未加载";
        runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        "application/vnd.ms-excel",
                        "text/csv", "text/comma-separated-values", "application/csv"
                    });
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(intent, REQ_IMPORT_SPREADSHEET);
                } catch (Exception e) {
                    try {
                        JSONObject p = new JSONObject();
                        p.put("ok", false);
                        p.put("error", "无法打开系统文件选择器：" + e.getMessage());
                        callSpreadsheetCallback("onImportResult", p);
                    } catch (Exception ignore) {}
                }
            }
        });
        return "OK";
    }

    private String startSpreadsheetExport(String filename, String rowsJson) {
        if (webView == null) return "ERROR:网页未加载";
        String safe = String.valueOf(filename == null ? "VoiceMate-timeline.xlsx" : filename).replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safe.toLowerCase().endsWith(".xlsx")) safe += ".xlsx";
        if (!safe.startsWith("VoiceMate")) safe = "VoiceMate-" + safe;
        pendingExportName = safe;
        pendingExportRows = rowsJson == null ? "[]" : rowsJson;
        final String title = safe;
        runOnUiThread(new Runnable() {
            @Override public void run() {
                try {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                    intent.putExtra(Intent.EXTRA_TITLE, title);
                    startActivityForResult(intent, REQ_EXPORT_SPREADSHEET);
                } catch (Exception e) {
                    pendingExportName = null; pendingExportRows = null;
                    try {
                        JSONObject p = new JSONObject();
                        p.put("ok", false);
                        p.put("error", "无法打开系统保存选择器：" + e.getMessage());
                        callSpreadsheetCallback("onExportResult", p);
                    } catch (Exception ignore) {}
                }
            }
        });
        return "OK";
    }

    private void callSpreadsheetCallback(final String method, final JSONObject payload) {
        final String js = "window.VoiceSpreadsheet && typeof VoiceSpreadsheet." + method + " === 'function' && VoiceSpreadsheet." + method + "(" + JSONObject.quote(payload.toString()) + ")";
        runOnUiThread(new Runnable() {
            @Override public void run() {
                try { if (webView != null) webView.evaluateJavascript(js, null); } catch (Exception e) {}
            }
        });
    }

    private String queryDisplayName(Uri uri) {
        String name = null;
        android.database.Cursor c = null;
        try {
            c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception e) {
        } finally { try { if (c != null) c.close(); } catch (Exception e) {} }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "spreadsheet";
        return name;
    }

    private byte[] readUriBytes(Uri uri) throws Exception {
        InputStream is = getContentResolver().openInputStream(uri);
        if (is == null) throw new Exception("无法打开文件");
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n, total = 0;
            while ((n = is.read(buf)) > 0) {
                total += n;
                if (total > 60 * 1024 * 1024) throw new Exception("文件过大（超过 60MB）");
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        } finally { try { is.close(); } catch (Exception ignore) {} }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        try {
            setIntent(intent);
            String id = intent == null ? null : intent.getStringExtra("vm_open_entry");
            if (id != null && !id.isEmpty()) {
                pendingOpenEntryId = id;
                if (webView != null) openPendingEntryIfNeeded();
            }
        } catch (Exception e) {}
    }

    private void openPendingEntryIfNeeded() {
        final String id = pendingOpenEntryId;
        if (id == null || id.isEmpty() || webView == null) return;
        pendingOpenEntryId = null;
        final String js = "(function(){var id=" + JSONObject.quote(id) + ";function t(){try{if(window.VoiceApp2&&typeof VoiceApp2.openLifeEntry==='function'){VoiceApp2.openLifeEntry(id);return;}}catch(e){}setTimeout(t,200);}t();})();";
        webView.postDelayed(new Runnable() {
            @Override public void run() {
                try { if (webView != null) webView.evaluateJavascript(js, null); } catch (Exception e) {}
            }
        }, 300);
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            // 始终交给网页的独立 Tab 返回栈处理；网页在根页面二次确认后调用 finishApp()
            webView.evaluateJavascript(
                "(function(){try{return (window.VoiceBack && window.VoiceBack()) ? 'handled' : 'exit';}catch(e){return 'exit';}})();",
                new ValueCallback<String>() {
                    @Override public void onReceiveValue(String value) {
                        if (value == null || value.indexOf("handled") < 0) finish();
                    }
                }
            );
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (pendingMicRequest != null) {
            try { pendingMicRequest.deny(); } catch (Exception e) {}
            pendingMicRequest = null;
        }
        if (pendingFileCallback != null) {
            try { pendingFileCallback.onReceiveValue(null); } catch (Exception e) {}
            pendingFileCallback = null;
        }
        pendingExportRows = null;
        pendingExportName = null;
        releaseWebMedia();
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(new WebViewClient());
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
