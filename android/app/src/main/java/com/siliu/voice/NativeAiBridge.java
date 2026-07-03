package com.siliu.voice;

import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NativeAiBridge {
    private static final String API_URL = "https://api.deepseek.com/chat/completions";
    private static final String DEFAULT_MODEL = "deepseek-v4-pro";
    private final WebView webView;
    private final SecureStore secureStore;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    public NativeAiBridge(MainActivity activity, WebView webView, SecureStore secureStore) {
        this.webView = webView;
        this.secureStore = secureStore;
    }

    @JavascriptInterface
    public void analyze(String payloadJson, String callbackId) {
        executor.submit(() -> {
            try {
                String apiKey = secureStore.get("deepseek_api_key");
                if (apiKey == null || apiKey.trim().isEmpty()) {
                    send(callbackId, errorPayload("missing_key", "DeepSeek API Key missing"));
                    return;
                }

                JSONObject payload = new JSONObject(payloadJson);
                String text = payload.optString("text", "");
                String model = payload.optString("model", DEFAULT_MODEL);
                JSONArray webHints = payload.optJSONArray("webHints");
                JSONObject response = callDeepSeek(apiKey, model, text, webHints == null ? new JSONArray() : webHints);
                send(callbackId, response.toString());
            } catch (Exception exception) {
                send(callbackId, errorPayload("request_failed", exception.getMessage()));
            }
        });
    }

    private JSONObject callDeepSeek(String apiKey, String model, String text, JSONArray webHints) throws Exception {
        JSONObject request = new JSONObject();
        request.put("model", model == null || model.trim().isEmpty() ? DEFAULT_MODEL : model.trim());
        request.put("stream", false);
        request.put("temperature", 0.4);
        request.put("max_tokens", 2400);
        request.put("response_format", new JSONObject().put("type", "json_object"));

        JSONArray messages = new JSONArray();
        messages.put(new JSONObject()
                .put("role", "system")
                .put("content", systemPrompt()));
        messages.put(new JSONObject()
                .put("role", "user")
                .put("content", userPrompt(text, webHints)));
        request.put("messages", messages);

        HttpURLConnection connection = (HttpURLConnection) new URL(API_URL).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Authorization", "Bearer " + apiKey.trim());
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");

        try (OutputStream outputStream = connection.getOutputStream()) {
            outputStream.write(request.toString().getBytes(StandardCharsets.UTF_8));
        }

        int status = connection.getResponseCode();
        InputStream inputStream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        String raw = readAll(inputStream);
        if (status >= 400) {
            throw new IllegalStateException(raw);
        }

        String content = extractMessageContent(new JSONObject(raw));
        JSONObject parsed = new JSONObject(stripJsonFence(content));
        if (parsed.has("analysis")) {
            return parsed;
        }
        return new JSONObject().put("analysis", parsed);
    }

    private String systemPrompt() {
        return "You are a Chinese voice insight organizer. Return only valid JSON. "
                + "The JSON object must contain exactly these keys: title, summary, polished, actions, questions, tags, webHints. "
                + "summary, actions, questions, tags and webHints are arrays. "
                + "Each webHints item has title, description, url and source. "
                + "Write the content in Simplified Chinese. Keep the user's original meaning. Do not fabricate facts.";
    }

    private String userPrompt(String text, JSONArray webHints) {
        return "Please output json for this voice transcript.\n\n"
                + "Transcript:\n" + text
                + "\n\nReference concepts:\n" + webHints.toString()
                + "\n\nRequired JSON example:\n"
                + "{"
                + "\"title\":\"一句自然的中文标题\","
                + "\"summary\":[\"要点1\",\"要点2\"],"
                + "\"polished\":\"整理后的文档正文\","
                + "\"actions\":[\"下一步行动\"],"
                + "\"questions\":[\"发散问题\"],"
                + "\"tags\":[\"标签\"],"
                + "\"webHints\":[{\"title\":\"概念\",\"description\":\"说明\",\"url\":\"https://example.com\",\"source\":\"source\"}]"
                + "}";
    }

    private String extractMessageContent(JSONObject response) throws Exception {
        JSONArray choices = response.optJSONArray("choices");
        if (choices == null || choices.length() == 0) {
            throw new IllegalStateException("No choices from DeepSeek API");
        }

        JSONObject choice = choices.optJSONObject(0);
        if (choice == null) {
            throw new IllegalStateException("Invalid DeepSeek choice");
        }

        JSONObject message = choice.optJSONObject("message");
        if (message == null) {
            throw new IllegalStateException("No message from DeepSeek API");
        }

        String content = message.optString("content", "");
        if (content.isEmpty()) {
            throw new IllegalStateException("Empty message from DeepSeek API");
        }
        return content;
    }

    private String stripJsonFence(String text) {
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.startsWith("```")) {
            trimmed = trimmed.replaceFirst("^```(?:json)?\\s*", "");
            trimmed = trimmed.replaceFirst("\\s*```$", "");
        }
        return trimmed.trim();
    }

    private String readAll(InputStream inputStream) throws Exception {
        if (inputStream == null) {
            return "";
        }
        StringBuilder builder = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(inputStream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                builder.append(line);
            }
        }
        return builder.toString();
    }

    private String errorPayload(String code, String message) {
        try {
            return new JSONObject()
                    .put("error", new JSONObject()
                            .put("code", code)
                            .put("message", message == null ? "" : message))
                    .toString();
        } catch (Exception ignored) {
            return "{\"error\":{\"code\":\"unknown\",\"message\":\"unknown\"}}";
        }
    }

    private void send(String callbackId, String payload) {
        String script = "window.__insightAIResponse("
                + JSONObject.quote(callbackId)
                + ","
                + JSONObject.quote(payload)
                + ")";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }
}
