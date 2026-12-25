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
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final int REQ_MIC = 1001;
    private static final int REQ_FILE = 1002;

    private WebView webView;
    private PermissionRequest pendingMicRequest;
    private ValueCallback<Uri[]> pendingFileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#0b0d12"));
        getWindow().setNavigationBarColor(Color.parseColor("#0b0d12"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b0d12"));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b0d12"));
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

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
        WebView.setWebContentsDebuggingEnabled(true);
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
                            request.grant(request.getResources());
                            return;
                        }
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            request.grant(request.getResources());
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
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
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
        public String pinCountdownWidget(String countdownId, String title, String targetDate) {
            try {
                return CountdownWidgetProvider.pinFromBridge((Activity) ctx, countdownId, title, targetDate);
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
                req.grant(req.getResources());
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
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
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
