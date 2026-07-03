package com.siliu.voice;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;

public class MainActivity extends Activity {
    private static final String TAG = "Siliu";
    private static final int AUDIO_PERMISSION_REQUEST = 7001;
    private WebView webView;
    private NativeSpeechBridge speechBridge;
    private float downX;
    private float downY;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        SecureStore secureStore = new SecureStore(this);
        WebView.setWebContentsDebuggingEnabled(true);
        Log.d(TAG, "MainActivity created");
        webView = new WebView(this);
        webView.setOnTouchListener(this::handleNativeTap);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        speechBridge = new NativeSpeechBridge(this, webView, secureStore);
        webView.addJavascriptInterface(new NativeVaultBridge(secureStore), "AndroidVault");
        webView.addJavascriptInterface(speechBridge, "AndroidSpeech");
        webView.addJavascriptInterface(new NativeAiBridge(this, webView, secureStore), "AndroidAI");

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClientCompat() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme())
                        && "appassets.androidplatform.net".equals(uri.getHost())) {
                    return false;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                startActivity(intent);
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                Log.d(TAG, "console: " + consoleMessage.message()
                        + " @" + consoleMessage.sourceId()
                        + ":" + consoleMessage.lineNumber());
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                        return;
                    }
                }
                request.deny();
            }
        });

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, AUDIO_PERMISSION_REQUEST);
        }

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
    }

    private boolean handleNativeTap(View view, MotionEvent event) {
        if (event.getAction() == MotionEvent.ACTION_DOWN) {
            downX = event.getX();
            downY = event.getY();
            return false;
        }

        if (event.getAction() != MotionEvent.ACTION_UP) {
            return false;
        }

        float dx = Math.abs(event.getX() - downX);
        float dy = Math.abs(event.getY() - downY);
        int height = view.getHeight();
        int width = view.getWidth();
        boolean looksLikeTap = dx < 32 && dy < 32;
        boolean inRecordBand = event.getY() > height * 0.18f && event.getY() < height * 0.36f;
        boolean insideCardWidth = event.getX() > width * 0.04f && event.getX() < width * 0.96f;

        if (looksLikeTap && inRecordBand && insideCardWidth) {
            Log.d(TAG, "native record tap x=" + event.getX() + " y=" + event.getY());
            speechBridge.toggleFromNativeTap();
            return true;
        }

        if (!looksLikeTap) {
            return false;
        }

        float xRatio = event.getX() / Math.max(1, width);
        float yRatio = event.getY() / Math.max(1, height);

        if (xRatio > 0.84f && yRatio > 0.035f && yRatio < 0.13f) {
            runPageAction("openSettings");
            return true;
        }

        if (xRatio > 0.04f && xRatio < 0.96f && yRatio > 0.80f && yRatio < 0.88f) {
            runPageAction("toggleWeb");
            return true;
        }

        if (yRatio > 0.91f) {
            if (xRatio < 0.68f) {
                runPageAction("organize");
                return true;
            }
            if (xRatio < 0.84f) {
                runPageAction("save");
                return true;
            }
            runPageAction("clear");
            return true;
        }

        runPageTap(event.getX(), event.getY(), width, height);
        return false;
    }

    private void runPageAction(String action) {
        Log.d(TAG, "native page action=" + action);
        String script = "window.__siliuNativeAction && window.__siliuNativeAction("
                + org.json.JSONObject.quote(action)
                + ")";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }

    private void runPageTap(float x, float y, int width, int height) {
        String script = "window.__siliuTapAt && window.__siliuTapAt("
                + x + "," + y + "," + width + "," + height + ")";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == AUDIO_PERMISSION_REQUEST && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            speechBridge.retryPendingStart();
        }
    }

    @Override
    protected void onDestroy() {
        speechBridge.destroy();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
