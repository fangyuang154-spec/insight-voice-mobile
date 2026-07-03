package com.siliu.voice;

import android.webkit.JavascriptInterface;

public class NativeVaultBridge {
    private final SecureStore secureStore;

    public NativeVaultBridge(SecureStore secureStore) {
        this.secureStore = secureStore;
    }

    @JavascriptInterface
    public String get(String key) {
        try {
            return secureStore.get(key);
        } catch (Exception ignored) {
            return "";
        }
    }

    @JavascriptInterface
    public void put(String key, String value) {
        try {
            secureStore.put(key, value);
        } catch (Exception ignored) {
            // Keep the bridge quiet; the web layer falls back gracefully.
        }
    }
}
