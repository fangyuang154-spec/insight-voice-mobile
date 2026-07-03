# 思流 - 语音灵感记录

这是一个手机优先的 PWA 原型，用来把临时想法、感悟和复盘快速变成结构化文档。

## 已实现

- 语音输入：浏览器支持时使用 Web Speech API 连续转写。
- Android APK：原生 WebView 壳，内置联网、系统语音识别和加密存储桥接。
- 录音反馈：麦克风音量条、记录时长、状态提示。
- 转写校对：保留可编辑原文，并标记口头语、长句缺少断句、疑似重复。
- 智能整理：生成标题、摘要、整理稿、行动项、发散问题和标签。
- 联网启发：从记录中提取关键词，查询中文维基开放接口，补充相关概念。
- 本地保存：网页登录版使用浏览器本地存储；APK 内使用 Android Keystore 加密保存。
- 文档导出：导出 Markdown 文件，方便进入 Word、Notion、飞书或 Obsidian。
- PWA：包含 manifest 和 service worker，可安装到手机桌面。

## 运行

在这个目录启动本地服务：

```powershell
cd D:\Users\李沁洋\Documents\blender\insight-voice-mobile
python -m http.server 5173
```

然后打开：

```text
http://localhost:5173
```

语音识别通常需要 HTTPS 或 localhost 环境。手机真机测试时，建议部署到 HTTPS 域名或用同局域网 HTTPS 调试工具。

## APK 打包

Android 工程位于：

```text
android/
```

构建前需要本机安装 Android SDK、Gradle 和 Java 17。当前项目已经检测到 Java 17，但没有检测到 Android SDK/Gradle。

安装好 Android Studio 后，可以打开 `android/` 目录，选择 `app` 模块构建 APK；或在 PowerShell 里运行：

```powershell
.\scripts\build-apk.ps1
```

Debug APK 默认输出位置：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

APK 内置三条原生桥接：

- `AndroidSpeech`：调用 Android 系统语音识别，避免 WebView 语音 API 不稳定。
- `AndroidAI`：由 Android 原生层请求 DeepSeek Chat Completions API，避免浏览器 CORS 限制。
- `AndroidVault`：用 Android Keystore + AES-GCM 加密保存本地记录和 API Key。

API Key 不会写死在源码里。首次安装后，在设置里粘贴一次 Key，应用会把它存进 Android Keystore 保护的加密区；后续整理文档时会直接联网。

## AI 接口

界面右上角可以填写一个分析接口地址。前端会发送：

```json
{
  "text": "原始转写文本",
  "webHints": [],
  "language": "zh-CN",
  "expectedSchema": {
    "title": "string",
    "summary": "string[]",
    "polished": "string",
    "actions": "string[]",
    "questions": "string[]",
    "tags": "string[]",
    "webHints": "array"
  }
}
```

接口返回 `analysis` 或直接返回同结构 JSON 即可。没有接口时，应用会自动使用本地整理逻辑。

## 产品路线

1. 移动端封装：用 Capacitor 或 React Native 包装为 iOS/Android 应用。
2. 语音增强：接入专业 ASR，加入热词、说话人习惯、二次标点和置信度回放。
3. 大模型整理：把本地整理替换成多轮理解，包括主题追踪、长期记忆和反问式引导。
4. 联网研究：从百科联想升级为搜索、资料阅读、来源引用和观点对照。
5. 私密同步：端到端加密、跨设备同步、按主题自动归档。
