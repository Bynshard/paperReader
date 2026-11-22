package io.moonlight.pad;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Menu;
import android.view.MenuItem;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Thin, offline-built WebView shell for the LAN/PWA reader.
 *
 * The desktop app owns the library and serves the same React bundle at
 * `http://<pc>:8765/?token=...`.  This shell only remembers that pairing URL and
 * renders it full-screen with JavaScript, DOM storage, local file downloads and
 * the JS alert/confirm dialogs the reader relies on.
 *
 * Two compatibility layers are injected into every page because the pairing
 * origin is plain HTTP (not a secure context):
 *
 *  - `crypto.randomUUID()` is missing there, while the reader uses it to tag AI
 *    requests.  A `crypto.getRandomValues()` based polyfill restores it.
 *  - `blob:` exports (text/CSV/Markdown downloads) cannot be opened by an
 *    external app URL handler, so the download listener fetches the Blob,
 *    base64-encodes it through a small JS bridge and writes it to Downloads,
 *    reporting success only after the bytes are on disk.
 *
 * Exports used to be emitted as `data:` URLs (WIDE-17).  The anchor wrapper
 * below rewrites those to `blob:` before the click so the write path is the
 * same one as above, and the download listener still decodes a `data:` URL
 * itself when one slips through (no `download` attribute, direct navigation).
 * A `data:` URL is never handed to ACTION_VIEW: no external app owns the
 * bytes, so that path reported success while nothing landed on disk.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "moonlight";
    private static final String KEY_URL = "pairing_url";
    private static final String DOWNLOAD_BRIDGE = "MoonlightBlobDownload";
    private static final int REQUEST_STORAGE = 41;
    private static final Pattern FILENAME_STAR =
            Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8|utf-8)?''([^;]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern FILENAME =
            Pattern.compile("filename\\s*=\\s*\"?([^\";]+)\"?", Pattern.CASE_INSENSITIVE);

    /**
     * Runs before the React bundle on every page start.  The randomUUID
     * fallback only depends on `getRandomValues`, which is available on
     * insecure origins, so AI request ids keep working over plain HTTP.
     */
    private static final String POLYFILL_JS =
            "(function(){" +
            "var c=window.crypto||(window.crypto={});" +
            "if(typeof c.randomUUID!=='function'){" +
            "var makeId=function(){" +
            "var b=new Uint8Array(16);" +
            "if(typeof c.getRandomValues==='function'){c.getRandomValues(b);}" +
            "else{for(var i=0;i<16;i++){b[i]=Math.floor(Math.random()*256);}}" +
            "b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;" +
            "var h=[];for(var i=0;i<16;i++){h.push((b[i]+256).toString(16).slice(1));}" +
            "return h[0]+h[1]+h[2]+h[3]+'-'+h[4]+h[5]+'-'+h[6]+h[7]+'-'+h[8]+h[9]+'-'+h[10]+h[11]+h[12]+h[13]+h[14]+h[15];" +
            "};" +
            "try{Object.defineProperty(c,'randomUUID',{value:makeId,configurable:true,writable:true});}catch(e){try{c.randomUUID=makeId;}catch(ignored){}}" +
            "}" +
            // The download listener cannot see the anchor's `download` attribute,
            // so remember the filename while the page still has it.  A `data:`
            // export is rewritten to an in-page Blob first: the native side can
            // fetch a blob URL, and a multi-megabyte data URL never has to travel
            // through the download listener (WIDE-17).  If the rewrite fails the
            // native `data:` decoder still gets the click and the filename hint.
            "try{" +
            "var proto=window.HTMLAnchorElement&&HTMLAnchorElement.prototype;" +
            "if(proto&&!proto.__moonlightBlobClick){" +
            "var original=proto.click;" +
            "var names=window.__moonlightBlobNames||(window.__moonlightBlobNames={});" +
            "var remember=function(url,name){try{if(url&&name){names[url]=name;}}catch(e){}};" +
            "var convert=function(anchor,name){" +
            "try{" +
            "fetch(anchor.href).then(function(response){return response.blob();}).then(function(blob){" +
            "var url=URL.createObjectURL(blob);" +
            "remember(url,name);" +
            "var copy=document.createElement('a');" +
            "copy.href=url;copy.download=name;copy.rel='noreferrer';copy.__moonlightConverted=true;" +
            "(document.body||document.documentElement).appendChild(copy);" +
            "copy.click();copy.remove();" +
            "setTimeout(function(){try{URL.revokeObjectURL(url);}catch(e){}},30000);" +
            "}).catch(function(){" +
            "try{window." + DOWNLOAD_BRIDGE + ".dataName(name);}catch(e){}" +
            "try{original.apply(anchor,[]);}catch(e){}" +
            "});" +
            "}catch(e){}" +
            "};" +
            "proto.click=function(){" +
            "try{" +
            "var href=this.href||'';var name=this.download||'';" +
            "if(name&&href.indexOf('blob:')===0){remember(href,name);}" +
            "else if(name&&href.indexOf('data:')===0&&!this.__moonlightConverted){" +
            "this.__moonlightConverted=true;convert(this,name);return;" +
            "}" +
            "}catch(e){}" +
            "return original.apply(this,arguments);" +
            "};proto.__moonlightBlobClick=true;" +
            "}" +
            "}catch(e){}" +
            "})();";

    private SharedPreferences prefs;
    private WebView web;
    private ValueCallback<Uri[]> fileChooser;
    private static final int REQUEST_FILES = 203;
    private final PendingBlobDownloads blobDownloads = new PendingBlobDownloads();
    /** Filename hinted by the anchor wrapper when a `data:` click is not rewritten. */
    private volatile String pendingDataName = "";
    /** Dedupe key for one `data:` export seen by both hooks within a moment. */
    private String lastDataSignature;
    private long lastDataAt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        openWebView(state);
    }

    private void showMainView(View content) {
        FrameLayout frame = new FrameLayout(this);
        frame.addView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        frame.requestApplyInsets();
    }

    private void openWebView(Bundle state) {
        blobDownloads.clear();
        if (web != null) {
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        web = new WebView(this);
        showMainView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new BlobDownloadBridge(), DOWNLOAD_BRIDGE);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    view.stopLoading();
                    view.loadDataWithBaseURL(null, "<html><body></body></html>", "text/html", "UTF-8", null);
                    showConnectionError("无法连接桌面端，请检查网络或修改配对地址");
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (web == view) {
                    blobDownloads.clear();
                    web = null;
                    showConnectionError("阅读页面已关闭，请重新加载");
                }
                if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                // Inject into the new document before its own scripts execute.
                injectPolyfills(view);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Safety net for WebViews that ignore evaluation during start.
                injectPolyfills(view);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() ? openOrKeep(request.getUrl()) : !isPairingOrigin(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openOrKeep(Uri.parse(url));
            }

            private boolean openOrKeep(Uri uri) {
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    // Same-origin LAN pages stay in the app; external links open
                    // in the user's browser instead of replacing the library.
                    if (isPairingOrigin(uri)) {
                        if (isPdfExport(uri)) { downloadPdf(uri, null); return true; }
                        return false;
                    }
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                        toast("无法打开链接：" + uri);
                    }
                    return true;
                }
                if ("data".equals(scheme) || "blob".equals(scheme)) {
                    // Self-contained export URLs have no external owner; keep
                    // them in the app instead of firing ACTION_VIEW.
                    String href = uri.toString();
                    if ("data".equals(scheme)) downloadDataUrl(href, null, null);
                    else downloadBlob(href, null, null);
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    toast("无法打开链接：" + uri);
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileChooser != null) fileChooser.onReceiveValue(null);
                fileChooser = callback;
                try {
                    startActivityForResult(params.createIntent(), REQUEST_FILES);
                } catch (RuntimeException error) {
                    fileChooser = null;
                    callback.onReceiveValue(null);
                    toast("无法打开文件选择器");
                }
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("确定", (dialog, which) -> result.confirm())
                        .setOnCancelListener(dialog -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("确定", (dialog, which) -> result.confirm())
                        .setNegativeButton("取消", (dialog, which) -> result.cancel())
                        .setOnCancelListener(dialog -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue == null ? "" : defaultValue);
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setView(input)
                        .setPositiveButton("确定", (dialog, which) -> result.confirm(input.getText().toString()))
                        .setNegativeButton("取消", (dialog, which) -> result.cancel())
                        .setOnCancelListener(dialog -> result.cancel())
                        .show();
                return true;
            }
        });

        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url == null) {
                toast("当前系统无法下载该文件，请使用桌面端导出");
                return;
            }
            if (url.startsWith("blob:")) {
                downloadBlob(url, contentDisposition, mimeType);
                return;
            }
            if (isDataUrl(url)) {
                downloadDataUrl(url, contentDisposition, mimeType);
                return;
            }
            Uri uri = Uri.parse(url);
            if (isPdfExport(uri)) {
                downloadPdf(uri, contentDisposition);
            } else {
                toast("当前系统无法下载该文件，请使用桌面端导出");
            }
        });

        injectPolyfills(web);
        if (state != null) {
            web.restoreState(state);
        } else {
            String saved = prefs.getString(KEY_URL, "");
            if (saved.isEmpty()) askForUrl();
            else web.loadUrl(saved);
        }
    }

    private void showConnectionError(String message) {
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.VERTICAL);
        android.widget.TextView notice = new android.widget.TextView(this);
        notice.setText(message);
        actions.addView(notice);
        Button retry = new Button(this);
        retry.setText("重新加载");
        retry.setOnClickListener(view -> openWebView(null));
        actions.addView(retry);
        Button pair = new Button(this);
        pair.setText("修改配对地址");
        pair.setOnClickListener(view -> askForUrl());
        actions.addView(pair);
        showMainView(actions);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_FILES || fileChooser == null) return;
        ValueCallback<Uri[]> callback = fileChooser;
        fileChooser = null;
        callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
    }

    private boolean isPdfExport(Uri uri) {
        String path = uri.getPath();
        return isPairingOrigin(uri) && path != null && path.startsWith("/api/pdf/")
                && uri.getQueryParameter("download") != null;
    }

    private void downloadPdf(Uri uri, String contentDisposition) {
        if (!ensureStoragePermission()) return;
        String token = uri.getQueryParameter("token");
        if (token == null || !token.matches("(?i)[0-9a-f]{32}")) {
            toast("配对已失效，请重新连接后导出");
            return;
        }
        Uri endpoint = uri.buildUpon().clearQuery().build();
        String name = uri.getQueryParameter("download");
        if (name == null || name.isEmpty()) name = filenameFromDisposition(contentDisposition);
        final String filename = sanitizeName(name, "application/pdf");
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(endpoint.toString()).openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(10_000);
                connection.setReadTimeout(30_000);
                connection.setRequestProperty("Authorization", "Bearer " + token);
                if (connection.getResponseCode() != 200) throw new IOException("下载请求失败");
                try (InputStream stream = connection.getInputStream()) {
                    writeDownload(filename, "application/pdf", stream);
                }
                runOnUiThread(() -> toast("已保存到下载目录"));
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> toast("导出 PDF 失败，请检查连接后重试"));
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "moonlight-pdf-download").start();
    }

    /** Restore crypto.randomUUID and export-filename capture on a page. */
    private void injectPolyfills(WebView view) {
        if (view != null) view.evaluateJavascript(POLYFILL_JS, null);
    }

    /** True when the export can be written; asks for permission otherwise. */
    private boolean ensureStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) return true;
        if (checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        toast("导出文件需要存储权限，请允许后重试");
        requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQUEST_STORAGE);
        return false;
    }

    /**
     * Write a `blob:` download the same way the browser would: fetch the Blob
     * in page context, send it back base64, and store it under Downloads.  The
     * existing file-sharing intent cannot handle blob URLs (there is no file
     * behind them), which is why the browser reported success while nothing
     * landed on disk.
     */
    static final class PendingBlobDownloads {
        static final class Download {
            final String name;
            final String mime;

            Download(String name, String mime) {
                this.name = name;
                this.mime = mime;
            }
        }

        private final ConcurrentHashMap<String, Download> pending = new ConcurrentHashMap<>();

        String register(String name, String mime) {
            String token = UUID.randomUUID().toString();
            pending.put(token, new Download(name, mime));
            return token;
        }

        Download take(String token) {
            return token == null ? null : pending.remove(token);
        }

        void clear() {
            pending.clear();
        }
    }

    private void downloadBlob(String url, String contentDisposition, String mimeType) {
        WebView view = web;
        if (view == null || !ensureStoragePermission()) return;
        String token = blobDownloads.register(filenameFromDisposition(contentDisposition), normalizeMime(mimeType));
        String script = "(function(){var url=" + jsString(url) + ";var token=" + jsString(token) + ";" +
                "function anchorName(){try{var map=window.__moonlightBlobNames||{};var name=map[url];return name||'';}catch(e){return '';}}" +
                "function send(name){fetch(url).then(function(response){return response.arrayBuffer();}).then(function(buffer){" +
                "var bytes=new Uint8Array(buffer),binary='',chunk=0x8000;" +
                "for(var i=0;i<bytes.length;i+=chunk){binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+chunk));}" +
                "window." + DOWNLOAD_BRIDGE + ".deliver(token,btoa(binary),name);" +
                "}).catch(function(error){try{window." + DOWNLOAD_BRIDGE + ".fail(token,String(error&&error.message||error));}catch(e){}});}" +
                "send(anchorName());})()";
        view.evaluateJavascript(script, null);
        view.postDelayed(() -> {
            if (blobDownloads.take(token) != null) toast("读取导出内容超时，请重试");
        }, 30_000);
        toast("正在准备导出文件…");
    }

    /** JS bridge: runs on the WebView's JavaBridge thread, so file IO is safe. */
    private final class BlobDownloadBridge {
        @JavascriptInterface
        public void deliver(String token, String base64, String name) {
            PendingBlobDownloads.Download download = blobDownloads.take(token);
            if (download == null) return;
            String suggested = (name == null || name.trim().isEmpty()) ? download.name : name;
            String safeName = sanitizeName(suggested, download.mime);
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                writeBlob(safeName, download.mime, bytes);
                runOnUiThread(() -> toast("导出完成：已保存到下载目录（" + safeName + "）"));
            } catch (Exception error) {
                String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
                runOnUiThread(() -> toast("保存导出文件失败：" + message));
            }
        }

        @JavascriptInterface
        public void fail(String token, String message) {
            if (blobDownloads.take(token) == null) return;
            String detail = message == null || message.isEmpty() ? "未知错误" : message;
            runOnUiThread(() -> toast("读取导出内容失败：" + detail));
        }

        /**
         * Remember the anchor filename seen for a `data:` click the page could
         * not rewrite to a Blob; the download listener cannot read the
         * `download` attribute itself.
         */
        @JavascriptInterface
        public void dataName(String name) {
            pendingDataName = name == null ? "" : name;
        }
    }

    private static boolean isDataUrl(String url) {
        return url != null && url.length() >= 5 && url.regionMatches(true, 0, "data:", 0, 5);
    }

    /**
     * Write a `data:` export.  The page normally rewrites these to `blob:` at
     * click time, but one can still arrive here (no `download` attribute,
     * direct navigation, or a failed rewrite).  The payload is decoded in
     * Java and written with the same on-disk path as a Blob export, so the
     * success toast only appears after the bytes are stored.
     */
    private void downloadDataUrl(String url, String contentDisposition, String mimeType) {
        if (url == null || !isDataUrl(url)) {
            toast("当前系统无法下载该文件，请使用桌面端导出");
            return;
        }
        if (!claimDataUrl(url)) return;
        if (!ensureStoragePermission()) return;
        final String hinted = pendingDataName;
        pendingDataName = "";
        final String dispositionName = filenameFromDisposition(contentDisposition);
        final String fallbackMime = normalizeMime(mimeType);
        toast("正在准备导出文件…");
        new Thread(() -> {
            try {
                DataPayload payload = decodeDataUrl(url);
                String mime = payload.mime.isEmpty() ? fallbackMime : payload.mime;
                String suggested = dispositionName.isEmpty() ? hinted : dispositionName;
                String name = sanitizeName(suggested, mime);
                writeBlob(name, mime, payload.bytes);
                runOnUiThread(() -> toast("导出完成：已保存到下载目录（" + name + "）"));
            } catch (Exception error) {
                String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
                runOnUiThread(() -> toast("保存导出文件失败：" + message));
            }
        }, "moonlight-data-export").start();
    }

    /**
     * True for the first sighting of this `data:` URL in a short window.  The
     * download listener and the navigation hook can both report one click;
     * without this guard a single export could be written twice.
     */
    private synchronized boolean claimDataUrl(String url) {
        long now = System.currentTimeMillis();
        String signature = url.length() + ":" + url.hashCode();
        if (signature.equals(lastDataSignature) && now - lastDataAt < 2000L) return false;
        lastDataSignature = signature;
        lastDataAt = now;
        return true;
    }

    /** Decoded body of a `data:` URL. */
    private static final class DataPayload {
        final byte[] bytes;
        final String mime;

        DataPayload(byte[] bytes, String mime) {
            this.bytes = bytes;
            this.mime = mime;
        }
    }

    /**
     * Decode a `data:` URL (RFC 2397), both base64 and percent-encoded forms.
     * The charset parameter is ignored because the payload bytes are written
     * verbatim, which is exactly what the browser would have stored.
     */
    private static DataPayload decodeDataUrl(String url) throws IOException {
        int comma = url.indexOf(',');
        if (comma < 0) throw new IOException("data: 链接缺少内容");
        String meta = url.substring(5, comma);
        String payload = url.substring(comma + 1);
        boolean base64 = false;
        String mime = "";
        for (String token : meta.split(";")) {
            String value = token.trim();
            if (value.isEmpty()) continue;
            if ("base64".equalsIgnoreCase(value)) {
                base64 = true;
                continue;
            }
            if (value.indexOf('=') >= 0) continue; // charset=utf-8 and friends
            if (mime.isEmpty() && value.indexOf('/') >= 0) mime = value.toLowerCase();
        }
        byte[] bytes = base64 ? decodeBase64Payload(payload) : percentDecode(payload);
        return new DataPayload(bytes, mime);
    }

    private static byte[] decodeBase64Payload(String payload) throws IOException {
        String encoded = payload.indexOf('%') >= 0
                ? new String(percentDecode(payload), StandardCharsets.ISO_8859_1)
                : payload;
        StringBuilder clean = new StringBuilder(encoded.length());
        for (int i = 0; i < encoded.length(); i++) {
            char c = encoded.charAt(i);
            if (!Character.isWhitespace(c)) clean.append(c);
        }
        String base64 = clean.toString();
        try {
            return Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException standard) {
            try {
                return Base64.decode(base64, Base64.URL_SAFE);
            } catch (IllegalArgumentException fallback) {
                throw new IOException("data: 链接的 base64 内容无法解码");
            }
        }
    }

    /** URL-decode to raw bytes; unescaped characters are encoded as UTF-8. */
    private static byte[] percentDecode(String value) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(value.length());
        int i = 0;
        while (i < value.length()) {
            char c = value.charAt(i);
            if (c == '%' && i + 2 < value.length()) {
                int high = Character.digit(value.charAt(i + 1), 16);
                int low = Character.digit(value.charAt(i + 2), 16);
                if (high >= 0 && low >= 0) {
                    out.write((high << 4) | low);
                    i += 3;
                    continue;
                }
            }
            int codePoint = value.codePointAt(i);
            byte[] encoded = new String(Character.toChars(codePoint)).getBytes(StandardCharsets.UTF_8);
            out.write(encoded, 0, encoded.length);
            i += Character.charCount(codePoint);
        }
        return out.toByteArray();
    }

    /** Persist the bytes and only return after they are written. */
    private void writeBlob(String name, String mime, byte[] bytes) throws IOException {
        if (bytes == null || bytes.length == 0) throw new IOException("导出内容为空");
        writeDownload(name, mime, new ByteArrayInputStream(bytes));
    }

    private static void copyDownload(InputStream source, OutputStream target) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        int count;
        while ((count = source.read(buffer)) != -1) target.write(buffer, 0, count);
    }

    private void writeDownload(String name, String mime, InputStream source) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            // MediaStore appends an extension when the supplied MIME type
            // disagrees with the filename. Keep bibliography and note suffixes.
            int dot = name.lastIndexOf('.');
            String storageMime = dot < 0 ? mime : MimeTypeMap.getSingleton()
                    .getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
            values.put(MediaStore.MediaColumns.MIME_TYPE,
                    storageMime == null ? "application/octet-stream" : storageMime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri target = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (target == null) throw new IOException("系统未能创建下载文件");
            try (OutputStream out = getContentResolver().openOutputStream(target)) {
                if (out == null) throw new IOException("无法打开下载文件");
                copyDownload(source, out);
                out.flush();
            } catch (IOException error) {
                // A failed write must not leave a 0-byte "export" in Downloads.
                try { getContentResolver().delete(target, null, null); } catch (Exception ignored) { }
                throw error;
            } catch (RuntimeException error) {
                try { getContentResolver().delete(target, null, null); } catch (Exception ignored) { }
                throw error;
            }
            ContentValues ready = new ContentValues();
            ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(target, ready, null, null);
            return;
        }
        File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!downloads.exists() && !downloads.mkdirs()) throw new IOException("无法创建下载目录");
        File target = new File(downloads, name);
        try (FileOutputStream out = new FileOutputStream(target)) {
            copyDownload(source, out);
            out.flush();
        } catch (IOException error) {
            target.delete();
            throw error;
        }
    }

    private static String normalizeMime(String mimeType) {
        if (mimeType == null || mimeType.trim().isEmpty()) return "application/octet-stream";
        String mime = mimeType.trim();
        int semicolon = mime.indexOf(';');
        return semicolon > 0 ? mime.substring(0, semicolon).trim() : mime;
    }

    private static String filenameFromDisposition(String contentDisposition) {
        if (contentDisposition == null) return "";
        Matcher star = FILENAME_STAR.matcher(contentDisposition);
        if (star.find()) {
            try {
                return Uri.decode(star.group(1).trim());
            } catch (Exception ignored) {
                return star.group(1).trim();
            }
        }
        Matcher plain = FILENAME.matcher(contentDisposition);
        if (plain.find()) return plain.group(1).trim();
        return "";
    }

    private static String sanitizeName(String raw, String mime) {
        String name = raw == null ? "" : raw.trim();
        name = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        while (name.startsWith(".")) name = name.substring(1);
        if (name.isEmpty()) name = "moonlight-export";
        String lower = name.toLowerCase();
        int dot = lower.lastIndexOf('.');
        if (dot < 0 || dot < lower.length() - 8) name = name + extensionFor(mime);
        if (name.length() > 120) {
            int ext = name.lastIndexOf('.');
            String suffix = ext > 0 && name.length() - ext <= 8 ? name.substring(ext) : "";
            name = name.substring(0, 120 - suffix.length()) + suffix;
        }
        return name;
    }

    private static String extensionFor(String mime) {
        String value = mime == null ? "" : mime.toLowerCase();
        if (value.contains("pdf")) return ".pdf";
        if (value.contains("json")) return ".json";
        if (value.contains("csv")) return ".csv";
        if (value.contains("markdown")) return ".md";
        if (value.contains("zip")) return ".zip";
        return ".txt";
    }

    private static String jsString(String value) {
        StringBuilder builder = new StringBuilder("\"");
        for (char c : value.toCharArray()) {
            switch (c) {
                case '\\': builder.append("\\\\"); break;
                case '"': builder.append("\\\""); break;
                case '\n': builder.append("\\n"); break;
                case '\r': builder.append("\\r"); break;
                case '\t': builder.append("\\t"); break;
                case '<': builder.append("\\u003c"); break;
                default:
                    if (c < 0x20) builder.append(String.format("\\u%04x", (int) c));
                    else builder.append(c);
            }
        }
        return builder.append('"').toString();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_STORAGE) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            toast(granted ? "存储权限已授予，请重新导出" : "未授予存储权限，无法保存到下载目录");
        }
    }

    /** Keep the configured pairing origin in the app, open other sites externally. */
    private boolean isPairingOrigin(Uri uri) {
        String saved = prefs.getString(KEY_URL, "");
        if (saved.isEmpty()) return false;
        try {
            Uri base = Uri.parse(saved);
            return base.getHost() != null && base.getHost().equalsIgnoreCase(uri.getHost())
                    && base.getScheme() != null && base.getScheme().equalsIgnoreCase(uri.getScheme())
                    && effectivePort(base) == effectivePort(uri);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static int effectivePort(Uri uri) {
        return uri.getPort() != -1 ? uri.getPort() : "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    private void askForUrl() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("http://192.168.1.10:8765/?token=...");
        input.setText(prefs.getString(KEY_URL, ""));
        new AlertDialog.Builder(this)
                .setTitle("连接桌面论文库")
                .setMessage("在桌面端「设置 → 平板伴读」复制配对链接，粘贴到这里。链接里的 token 用于免登录访问，请勿分享。")
                .setView(input)
                .setPositiveButton("连接", (dialog, which) -> {
                    String value = input.getText().toString().trim();
                    if (!value.startsWith("http://") && !value.startsWith("https://")) {
                        toast("配对链接需以 http:// 或 https:// 开头");
                        return;
                    }
                    prefs.edit().putString(KEY_URL, value).apply();
                    openWebView(null);
                })
                .setNegativeButton("稍后", null)
                .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, 1, 0, "修改配对地址");
        menu.add(0, 2, 1, "重新加载");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == 1) {
            askForUrl();
            return true;
        }
        if (item.getItemId() == 2) {
            web.reload();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            new AlertDialog.Builder(this).setMessage("返回平板桌面？")
                    .setPositiveButton("返回桌面", (dialog, which) -> moveTaskToBack(true))
                    .setNeutralButton("修改配对地址", (dialog, which) -> askForUrl())
                    .setNegativeButton("继续阅读", null).show();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) web.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        blobDownloads.clear();
        if (fileChooser != null) {
            fileChooser.onReceiveValue(null);
            fileChooser = null;
        }
        if (web != null) {
            web.stopLoading();
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
}
