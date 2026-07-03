package com.siliu.voice;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NativeSpeechBridge {
    private static final String TAG = "SiliuSpeech";
    private static final String DEFAULT_ASR_URL = "https://api.siliconflow.cn/v1/audio/transcriptions";
    private static final String DEFAULT_ASR_MODEL = "FunAudioLLM/SenseVoiceSmall";
    private static final int SAMPLE_RATE = 16000;
    private static final int CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO;
    private static final int AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT;

    private final Activity activity;
    private final WebView webView;
    private final SecureStore secureStore;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private AudioRecord audioRecord;
    private Thread recordThread;
    private File recordingFile;
    private boolean recording;
    private boolean transcribing;
    private String pendingLanguage = "zh-CN";

    public NativeSpeechBridge(Activity activity, WebView webView, SecureStore secureStore) {
        this.activity = activity;
        this.webView = webView;
        this.secureStore = secureStore;
    }

    @JavascriptInterface
    public void start(String language) {
        pendingLanguage = language == null || language.isEmpty() ? "zh-CN" : language;
        Log.d(TAG, "record start requested language=" + pendingLanguage);
        activity.runOnUiThread(() -> {
            if (recording || transcribing) {
                return;
            }
            if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                Log.d(TAG, "RECORD_AUDIO missing, requesting");
                activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 7001);
                return;
            }
            startRecording();
        });
    }

    public void toggleFromNativeTap() {
        activity.runOnUiThread(() -> {
            if (recording) {
                stopInternal();
                return;
            }
            start(pendingLanguage);
        });
    }

    @JavascriptInterface
    public void stop() {
        Log.d(TAG, "record stop requested");
        activity.runOnUiThread(this::stopInternal);
    }

    public void retryPendingStart() {
        if (!recording && !transcribing) {
            start(pendingLanguage);
        }
    }

    public void destroy() {
        recording = false;
        stopAudioRecord();
        executor.shutdownNow();
    }

    private void startRecording() {
        try {
            int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT);
            int bufferSize = Math.max(minBuffer, SAMPLE_RATE * 2);
            audioRecord = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    CHANNEL_CONFIG,
                    AUDIO_FORMAT,
                    bufferSize
            );

            if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
                throw new IllegalStateException("AudioRecord init failed");
            }

            recordingFile = File.createTempFile("siliu-recording-", ".pcm", activity.getCacheDir());
            recording = true;
            updateRecordingUi(true, "录音中");
            send("partial", "", 0, "录音中");
            audioRecord.startRecording();

            recordThread = new Thread(() -> writeAudioLoop(bufferSize), "SiliuAudioRecord");
            recordThread.start();
            Log.d(TAG, "recording raw pcm to " + recordingFile.getAbsolutePath());
        } catch (Exception exception) {
            Log.e(TAG, "start recording failed", exception);
            recording = false;
            stopAudioRecord();
            updateRecordingUi(false, "录音失败");
            send("error", "", 0, "录音失败，请检查麦克风权限");
        }
    }

    private void writeAudioLoop(int bufferSize) {
        byte[] buffer = new byte[bufferSize];
        try (FileOutputStream output = new FileOutputStream(recordingFile)) {
            while (recording && audioRecord != null) {
                int read = audioRecord.read(buffer, 0, buffer.length);
                if (read > 0) {
                    output.write(buffer, 0, read);
                }
            }
            output.flush();
        } catch (Exception exception) {
            Log.e(TAG, "write audio failed", exception);
        }
    }

    private void stopInternal() {
        if (!recording) {
            return;
        }
        Log.d(TAG, "stop recording and transcribe");
        recording = false;
        stopAudioRecord();
        updateRecordingUi(false, "转写中");
        send("partial", "", 0, "转写中");
        webView.postDelayed(this::transcribeRecording, 200);
    }

    private void stopAudioRecord() {
        try {
            if (audioRecord != null) {
                if (audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    audioRecord.stop();
                }
                audioRecord.release();
            }
        } catch (Exception exception) {
            Log.e(TAG, "stop audio record failed", exception);
        } finally {
            audioRecord = null;
        }

        Thread thread = recordThread;
        if (thread != null && thread != Thread.currentThread()) {
            try {
                thread.join(700);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        }
        recordThread = null;
    }

    private void transcribeRecording() {
        if (recordingFile == null || !recordingFile.exists() || recordingFile.length() < 1024) {
            Log.e(TAG, "recording file missing or too small");
            transcribing = false;
            updateRecordingUi(false, "继续记录");
            send("error", "", 0, "录音太短，没听清");
            return;
        }

        transcribing = true;
        executor.submit(() -> {
            try {
                String apiKey = secureStore.get("asr_api_key");
                if (apiKey == null || apiKey.trim().isEmpty()) {
                    apiKey = secureStore.get("deepseek_api_key");
                }
                if (apiKey == null || apiKey.trim().isEmpty()) {
                    throw new IllegalStateException("missing_asr_key");
                }
                File wavFile = writeWav(recordingFile);
                Log.d(TAG, "start cloud ASR bytes=" + wavFile.length());
                String text = callCloudAsr(apiKey, wavFile);
                transcribing = false;
                activity.runOnUiThread(() -> updateRecordingUi(false, "继续记录"));
                if (text == null || text.trim().isEmpty()) {
                    send("error", "", 0, "云端转写没有识别到文字");
                    return;
                }
                send("final", text.trim(), 0, null);
            } catch (Exception exception) {
                Log.e(TAG, "cloud ASR failed", exception);
                transcribing = false;
                activity.runOnUiThread(() -> updateRecordingUi(false, "继续记录"));
                String message = "missing_asr_key".equals(exception.getMessage())
                        ? "请在设置里填写转写 API Key"
                        : "云端转写失败：" + exception.getMessage();
                send("error", "", 0, message);
            }
        });
    }

    private File writeWav(File pcmFile) throws Exception {
        File wavFile = File.createTempFile("siliu-recording-", ".wav", activity.getCacheDir());
        byte[] pcm = Files.readAllBytes(pcmFile.toPath());
        try (FileOutputStream output = new FileOutputStream(wavFile)) {
            writeWavHeader(output, pcm.length);
            output.write(pcm);
        }
        return wavFile;
    }

    private void writeWavHeader(OutputStream output, int pcmLength) throws Exception {
        int byteRate = SAMPLE_RATE * 2;
        int totalDataLen = pcmLength + 36;
        output.write(new byte[]{
                'R', 'I', 'F', 'F',
                (byte) (totalDataLen & 0xff), (byte) ((totalDataLen >> 8) & 0xff), (byte) ((totalDataLen >> 16) & 0xff), (byte) ((totalDataLen >> 24) & 0xff),
                'W', 'A', 'V', 'E',
                'f', 'm', 't', ' ',
                16, 0, 0, 0,
                1, 0,
                1, 0,
                (byte) (SAMPLE_RATE & 0xff), (byte) ((SAMPLE_RATE >> 8) & 0xff), (byte) ((SAMPLE_RATE >> 16) & 0xff), (byte) ((SAMPLE_RATE >> 24) & 0xff),
                (byte) (byteRate & 0xff), (byte) ((byteRate >> 8) & 0xff), (byte) ((byteRate >> 16) & 0xff), (byte) ((byteRate >> 24) & 0xff),
                2, 0,
                16, 0,
                'd', 'a', 't', 'a',
                (byte) (pcmLength & 0xff), (byte) ((pcmLength >> 8) & 0xff), (byte) ((pcmLength >> 16) & 0xff), (byte) ((pcmLength >> 24) & 0xff)
        });
    }

    private String callCloudAsr(String apiKey, File wavFile) throws Exception {
        String boundary = "----SiliuBoundary" + UUID.randomUUID();
        HttpURLConnection connection = (HttpURLConnection) new URL(DEFAULT_ASR_URL).openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(30000);
        connection.setReadTimeout(120000);
        connection.setDoOutput(true);
        connection.setRequestProperty("Authorization", "Bearer " + apiKey.trim());
        connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

        try (OutputStream output = connection.getOutputStream()) {
            writeFormField(output, boundary, "model", DEFAULT_ASR_MODEL);
            writeFileField(output, boundary, "file", wavFile, "audio/wav");
            output.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        }

        int status = connection.getResponseCode();
        InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        String raw = readAll(input);
        Log.d(TAG, "cloud ASR status=" + status + " rawLength=" + raw.length());
        if (status >= 400) {
            throw new IllegalStateException(raw);
        }
        return new JSONObject(raw).optString("text", "");
    }

    private void writeFormField(OutputStream output, String boundary, String name, String value) throws Exception {
        output.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(value.getBytes(StandardCharsets.UTF_8));
        output.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private void writeFileField(OutputStream output, String boundary, String name, File file, String mime) throws Exception {
        output.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(("Content-Disposition: form-data; name=\"" + name + "\"; filename=\"recording.wav\"\r\n").getBytes(StandardCharsets.UTF_8));
        output.write(("Content-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        Files.copy(file.toPath(), output);
        output.write("\r\n".getBytes(StandardCharsets.UTF_8));
    }

    private String readAll(InputStream inputStream) throws Exception {
        if (inputStream == null) {
            return "";
        }
        byte[] bytes = new byte[8192];
        StringBuilder builder = new StringBuilder();
        int read;
        while ((read = inputStream.read(bytes)) != -1) {
            builder.append(new String(bytes, 0, read, StandardCharsets.UTF_8));
        }
        return builder.toString();
    }

    private void send(String type, String text, double confidence, String message) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("type", type);
            payload.put("text", text == null ? "" : text);
            payload.put("confidence", confidence);
            if (message != null) {
                payload.put("message", message);
            }
            String raw = JSONObject.quote(payload.toString());
            String script = ""
                    + "(function(raw){"
                    + "var e=JSON.parse(raw);"
                    + "if(window.__nativeSpeechResult){window.__nativeSpeechResult(raw);return;}"
                    + "var s=document.getElementById('speechState');"
                    + "var i=document.getElementById('interimText');"
                    + "var t=document.getElementById('transcriptInput');"
                    + "if(e.type==='partial'&&i){i.textContent=e.message||e.text||'';}"
                    + "if(e.type==='error'&&s){s.textContent=e.message||'speech_error';}"
                    + "if(e.type==='final'&&t){"
                    + "var text=(e.text||'').replace(/\\s+/g,'');"
                    + "var current=t.value.trim();"
                    + "var sep=current&&!/[。！？!?；;，,]$/.test(current)?'。':'';"
                    + "t.value=current?current+sep+text:text;"
                    + "if(i)i.textContent='';"
                    + "}"
                    + "})(" + raw + ")";
            webView.post(() -> webView.evaluateJavascript(script, null));
        } catch (Exception exception) {
            Log.e(TAG, "send failed", exception);
        }
    }

    private void updateRecordingUi(boolean isRecording, String status) {
        String script = ""
                + "(function(){"
                + "var b=document.getElementById('recordBtn');"
                + "var label=document.getElementById('recordLabel');"
                + "var state=document.getElementById('speechState');"
                + "if(b){"
                + (isRecording
                    ? "b.classList.add('recording');b.setAttribute('aria-pressed','true');"
                    : "b.classList.remove('recording');b.setAttribute('aria-pressed','false');")
                + "}"
                + "if(label)label.textContent=" + JSONObject.quote(isRecording ? "正在录音" : "继续记录") + ";"
                + "if(state)state.textContent=" + JSONObject.quote(status) + ";"
                + "})()";
        webView.post(() -> webView.evaluateJavascript(script, null));
    }
}
