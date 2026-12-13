package com.colorfil.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Colorfil 取色替换 —— WebView 壳。
 * 页面真身在 assets/index.html（构建时由仓库根 colorfil.html 拷入），原生只管三件事：
 * 选图（文件选择器）、存图（分块接收 PNG 写进相册）、返回手势。
 *
 * 工具链约束（d8 8.2.2）：嵌套类一律 static、不用匿名类、泛型接口用 raw type。
 */
public class MainActivity extends Activity {

    private static final int FILE_REQ = 51001;
    private ValueCallback mFileCallback;
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);   // 容差 / 羽化 / 目标色记忆
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);
        ws.setAllowFileAccess(true);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setTextZoom(100);
        webView.addJavascriptInterface(new Bridge(this), "Android");
        webView.setWebViewClient(new WebViewClient());
        // API 21+ 不重写 onShowFileChooser 时 <input type=file> 在 WebView 里点了没反应
        webView.setWebChromeClient(new FileChooserClient(this));
        webView.loadUrl("file:///android_asset/index.html");
        setContentView(webView);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** 打开系统选图器前屏幕的旋转状态：选图器多半只支持竖屏，返回后要按它转回去。 */
    private int mRotBeforePick = -1;
    private boolean mFixRotation = false;

    @Override
    protected void onResume() {
        super.onResume();
        // 系统选图器通常只支持竖屏：从它返回后显示会停在竖屏，直到用户再转一次手机。
        // 这里按打开选图器前的方向把显示转回去，短暂锁一下再放开，重新交给传感器。
        if (mFixRotation) {
            mFixRotation = false;
            if (mRotBeforePick == android.view.Surface.ROTATION_90 || mRotBeforePick == android.view.Surface.ROTATION_270) {
                setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            } else if (mRotBeforePick >= 0) {
                setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
            }
            webView.postDelayed(new RotationRelease(this), 800);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_REQ) {
            mFixRotation = true;   // 随后的 onResume 按选图前的方向恢复显示
            Uri[] uris = null;
            if (resultCode == RESULT_OK && data != null) {
                // 多选回传是 ClipData（getData() 为 null），单选走 getData()
                java.util.ArrayList<Uri> list = new java.util.ArrayList<Uri>();
                if (data.getClipData() != null) {
                    android.content.ClipData cd = data.getClipData();
                    for (int i = 0; i < cd.getItemCount(); i++) list.add(cd.getItemAt(i).getUri());
                } else if (data.getData() != null) {
                    list.add(data.getData());
                }
                if (!list.isEmpty()) uris = (Uri[]) list.toArray(new Uri[list.size()]);
            }
            if (mFileCallback != null) {
                mFileCallback.onReceiveValue(uris);
                mFileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        // 先让页面处理（收起颜色选择浮层），页面放弃时才退出
        webView.evaluateJavascript("(window.__colorfilBack ? window.__colorfilBack() : false)",
                new BackHandler(this));
    }

    /** 返回手势回调：页面已处理（true）就不动，否则结束 Activity。 */
    static class BackHandler implements ValueCallback {
        private final Activity activity;
        BackHandler(Activity activity) { this.activity = activity; }
        @Override
        public void onReceiveValue(Object result) {
            String r = (result == null) ? null : String.valueOf(result);
            if ("true".equals(r)) return;
            activity.finish();
        }
    }

    /** 提供给页面的原生能力：分块存图 + 剪贴板。 */
    static class Bridge {
        private final Activity activity;
        private ByteArrayOutputStream buf;
        private String pendingMime;
        private String pendingName;

        Bridge(Activity activity) { this.activity = activity; }

        /** 导出第一步：登记文件名与类型，开始收块。 */
        @JavascriptInterface
        public synchronized String beginImage(String mime, String name) {
            String safe = (name == null || name.length() == 0) ? defaultName() : name;
            safe = safe.replace('/', '_').replace('\\', '_');
            buf = new ByteArrayOutputStream();
            pendingMime = (mime == null || mime.length() == 0) ? "image/png" : mime;
            pendingName = safe;
            return "ok";
        }

        /** 导出第二步：逐块收 base64。整张图几十 MB 的字符串一次过桥不稳，页面按 384KB 切。 */
        @JavascriptInterface
        public synchronized String appendImage(String b64) {
            if (buf == null) return "err:未开始";
            try {
                buf.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT));
                return "ok";
            } catch (Exception e) {
                buf = null;
                return "err:" + e.getMessage();
            }
        }

        /** 导出第三步：落盘到相册 Pictures/Colorfil。 */
        @JavascriptInterface
        public synchronized String finishImage() {
            if (buf == null) return "err:未开始";
            try {
                writeImage(buf.toByteArray(), pendingMime, pendingName);
                final String done = pendingName;
                activity.runOnUiThread(new ToastRunner(activity, "已保存 " + done));
                return "ok:" + done;
            } catch (Exception e) {
                return "err:" + e.getMessage();
            } finally {
                buf = null;
            }
        }

        /**
         * API 29+ 走 MediaStore 不需要存储权限；API 21-28 写公共 Pictures 目录
         * （WRITE_EXTERNAL_STORAGE 已在 manifest 里声明，maxSdkVersion 28）。
         */
        private void writeImage(byte[] bytes, String mime, String name) throws Exception {
            OutputStream os;
            if (Build.VERSION.SDK_INT >= 29) {
                android.content.ContentValues cv = new android.content.ContentValues();
                cv.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name);
                cv.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
                cv.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Colorfil");
                android.content.ContentResolver cr = activity.getContentResolver();
                Uri uri = cr.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new RuntimeException("MediaStore insert null");
                os = cr.openOutputStream(uri);
            } else {
                File dir = new File(android.os.Environment
                        .getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES), "Colorfil");
                if (!dir.exists()) dir.mkdirs();
                os = new FileOutputStream(new File(dir, name));
            }
            try {
                os.write(bytes);
                os.flush();
            } finally {
                os.close();
            }
        }

        private String defaultName() {
            String ts = new java.text.SimpleDateFormat("yyyyMMdd_HHmmss", java.util.Locale.US)
                    .format(new java.util.Date());
            return "colorfil_" + ts + ".png";
        }

        /** file:// 页面里 navigator.clipboard 常被拒，页面兜底走这里。 */
        @JavascriptInterface
        public boolean copyToClipboard(String text) {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager)
                        activity.getSystemService(android.content.Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(android.content.ClipData.newPlainText("Colorfil", text));
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }

    /** Toast 须在 UI 线程显示。 */
    /** 选图器返回后把方向锁放开，重新交给传感器（用户再转手机仍能自动旋转）。 */
    static class RotationRelease implements Runnable {
        private final Activity activity;
        RotationRelease(Activity activity) { this.activity = activity; }
        @Override
        public void run() {
            if (activity == null || activity.isFinishing()) return;
            activity.setRequestedOrientation(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    static class ToastRunner implements Runnable {
        private final Activity activity;
        private final String msg;
        ToastRunner(Activity activity, String msg) { this.activity = activity; this.msg = msg; }
        @Override
        public void run() {
            Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show();
        }
    }

    /** 选图用的文件选择器：与 tookies 终态一致走 OPEN_DOCUMENT（文件名是真名）。 */
    static class FileChooserClient extends WebChromeClient {
        private final MainActivity activity;
        FileChooserClient(MainActivity activity) { this.activity = activity; }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback cb, FileChooserParams params) {
            if (activity.mFileCallback != null) activity.mFileCallback.onReceiveValue(null);
            activity.mFileCallback = cb;
            try {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] accTypes = params.getAcceptTypes();
                java.util.ArrayList<String> mimes = new java.util.ArrayList<String>();
                if (accTypes != null) {
                    for (int i = 0; i < accTypes.length; i++) {
                        String t = accTypes[i];
                        // 只收真 MIME（含 "/"），".png" 之类的扩展名条目不进 EXTRA_MIME_TYPES
                        if (t != null && t.length() > 0 && t.indexOf('/') >= 0 && !t.equals("*/*")) mimes.add(t);
                    }
                }
                if (!mimes.isEmpty()) {
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[mimes.size()]));
                }
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                activity.mRotBeforePick = activity.getWindowManager().getDefaultDisplay().getRotation();
                activity.startActivityForResult(intent, FILE_REQ);
                return true;
            } catch (Exception e) {
                activity.mFileCallback = null;
                // 不静默吞异常：按钮没反应时要能看到原因
                activity.runOnUiThread(new ToastRunner(activity, "文件选择器打开失败: " + e.getMessage()));
                return false;
            }
        }
    }
}
