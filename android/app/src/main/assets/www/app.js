const STORE_KEY = "insight_voice_notes_v1";
const SETTINGS_KEY = "insight_voice_settings_v1";
const NATIVE_AI_TIMEOUT_MS = 45000;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const nativeAiCallbacks = new Map();

window.__insightAIResponse = (callbackId, rawJson) => {
  const callback = nativeAiCallbacks.get(callbackId);
  if (!callback) return;
  nativeAiCallbacks.delete(callbackId);
  callback(rawJson);
};

window.__nativeSpeechResult = (rawJson) => {
  try {
    const event = JSON.parse(rawJson);
    if (event.type === "partial") {
      dom.interimText.textContent = event.message || event.text || "";
      return;
    }
    if (event.type === "replace") {
      replaceTranscript(event.oldText || "", event.text || "", event.confidence);
      dom.interimText.textContent = "";
      return;
    }
    if (event.type === "final") {
      appendTranscript(event.text || "", event.confidence);
      dom.interimText.textContent = "";
      return;
    }
    if (event.type === "error") {
      dom.speechState.textContent = event.message || "语音已暂停";
    }
  } catch {
    dom.speechState.textContent = "语音已暂停";
  }
};

const dom = {
  recordBtn: $("#recordBtn"),
  recordLabel: $("#recordLabel"),
  recordTime: $("#recordTime"),
  speechState: $("#speechState"),
  levelBar: $("#levelBar"),
  transcriptInput: $("#transcriptInput"),
  interimText: $("#interimText"),
  confidenceValue: $("#confidenceValue"),
  flagCount: $("#flagCount"),
  organizeBtn: $("#organizeBtn"),
  saveBtn: $("#saveBtn"),
  clearBtn: $("#clearBtn"),
  exportBtn: $("#exportBtn"),
  webToggle: $("#webToggle"),
  documentView: $("#documentView"),
  noteList: $("#noteList"),
  noteCount: $("#noteCount"),
  connectionPill: $("#connectionPill"),
  settingsBtn: $("#settingsBtn"),
  settingsDialog: $("#settingsDialog"),
  settingsSaveBtn: $("#settingsSaveBtn"),
  endpointInput: $("#endpointInput"),
  apiKeyInput: $("#apiKeyInput"),
  asrApiKeyInput: $("#asrApiKeyInput"),
  modelInput: $("#modelInput"),
  languageSelect: $("#languageSelect"),
  securityHint: $("#securityHint"),
};

const state = {
  notes: loadNotes(),
  settings: loadSettings(),
  activeNoteId: null,
  activeTab: "doc",
  analysis: null,
  isRecording: false,
  recognition: null,
  mediaRecorder: null,
  audioStream: null,
  audioContext: null,
  analyser: null,
  levelFrame: 0,
  timer: 0,
  startedAt: 0,
  confidenceSamples: [],
  flags: [],
  lastMarkdown: "",
};

dom.endpointInput.value = state.settings.endpoint || "";
dom.modelInput.value = state.settings.model || "deepseek-v4-pro";
dom.languageSelect.value = state.settings.language || "zh-CN";

initialize();

function initialize() {
  window.__siliuMainReady = true;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }

  renderNotes();
  renderEmptyDocument();
  updateConnectionPill();
  updateSecurityHint();
  wireEvents();
}

function wireEvents() {
  dom.recordBtn.addEventListener("click", toggleRecording);
  dom.organizeBtn.addEventListener("click", organizeCurrentText);
  dom.saveBtn.addEventListener("click", saveCurrentNote);
  dom.clearBtn.addEventListener("click", clearCurrent);
  dom.exportBtn.addEventListener("click", exportMarkdown);
  dom.transcriptInput.addEventListener("input", () => {
    state.flags = findTranscriptFlags(dom.transcriptInput.value);
    updateQuality();
  });
  dom.webToggle.addEventListener("change", updateConnectionPill);
  dom.settingsBtn.addEventListener("click", () => dom.settingsDialog.showModal());
  dom.settingsSaveBtn.addEventListener("click", () => {
    state.settings.endpoint = dom.endpointInput.value.trim();
    state.settings.model = dom.modelInput.value.trim() || "deepseek-v4-pro";
    state.settings.language = dom.languageSelect.value;
    const apiKey = dom.apiKeyInput.value.trim();
    if (apiKey) {
      saveSecret("deepseek_api_key", apiKey);
      state.settings.apiKeySaved = true;
      dom.apiKeyInput.value = "";
    }
    const asrApiKey = dom.asrApiKeyInput.value.trim();
    if (asrApiKey) {
      saveSecret("asr_api_key", asrApiKey);
      state.settings.asrApiKeySaved = true;
      dom.asrApiKeyInput.value = "";
    }
    saveSettings();
    updateConnectionPill();
    updateSecurityHint();
  });
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.activeTab = tab.dataset.tab;
      $$(".tab").forEach((item) => item.classList.toggle("active", item === tab));
      renderAnalysis();
    });
  });
}

async function toggleRecording() {
  if (state.isRecording) {
    stopRecording();
    return;
  }

  state.isRecording = true;
  state.startedAt = Date.now();
  state.confidenceSamples = [];
  dom.recordBtn.classList.add("recording");
  dom.recordBtn.setAttribute("aria-pressed", "true");
  dom.recordLabel.textContent = "正在记录";
  dom.speechState.textContent = "聆听中";
  state.timer = window.setInterval(updateTimer, 250);

  if (!window.AndroidSpeech?.start) {
    await startAudioMeter();
  }
  startSpeechRecognition();
}

function stopRecording() {
  state.isRecording = false;
  dom.recordBtn.classList.remove("recording");
  dom.recordBtn.setAttribute("aria-pressed", "false");
  dom.recordLabel.textContent = "继续记录";
  dom.speechState.textContent = "已暂停";
  dom.interimText.textContent = "";
  window.clearInterval(state.timer);
  stopAudioMeter();

  if (state.recognition) {
    state.recognition.onend = null;
    state.recognition.stop();
  }
  if (window.AndroidSpeech?.stop) {
    window.AndroidSpeech.stop();
  }

  if (state.mediaRecorder && state.mediaRecorder.state !== "inactive") {
    state.mediaRecorder.stop();
  }
}

function startSpeechRecognition() {
  if (window.AndroidSpeech?.start) {
    try {
      window.AndroidSpeech.start(state.settings.language || "zh-CN");
      return;
    } catch {
      dom.speechState.textContent = "语音桥接不可用";
    }
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    dom.speechState.textContent = "手动输入";
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = state.settings.language || "zh-CN";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 3;

  recognition.onresult = (event) => {
    let finalText = "";
    let interim = "";

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = cleanTranscript(result[0]?.transcript || "");
      if (result.isFinal) {
        finalText += transcript;
        if (typeof result[0]?.confidence === "number") {
          state.confidenceSamples.push(result[0].confidence);
        }
      } else {
        interim += transcript;
      }
    }

    if (finalText) {
      appendTranscript(finalText);
    }

    dom.interimText.textContent = interim;
  };

  recognition.onerror = (event) => {
    dom.speechState.textContent = speechErrorLabel(event.error);
  };

  recognition.onend = () => {
    if (state.isRecording) {
      try {
        recognition.start();
      } catch {
        dom.speechState.textContent = "等待中";
      }
    }
  };

  state.recognition = recognition;

  try {
    recognition.start();
  } catch {
    dom.speechState.textContent = "手动输入";
  }
}

function appendTranscript(finalText, confidence) {
  const text = cleanTranscript(finalText);
  if (!text) return;
  if (typeof confidence === "number" && confidence > 0) {
    state.confidenceSamples.push(confidence);
  }
  const current = dom.transcriptInput.value.trim();
  dom.transcriptInput.value = current ? `${current}${needsSeparator(current) ? "。" : ""}${text}` : text;
  state.flags = findTranscriptFlags(dom.transcriptInput.value);
  updateQuality();
}

function replaceTranscript(oldText, nextText, confidence) {
  const oldClean = cleanTranscript(oldText);
  const nextClean = cleanTranscript(nextText);
  if (!nextClean) return;
  if (typeof confidence === "number" && confidence > 0) {
    state.confidenceSamples.push(confidence);
  }

  const current = dom.transcriptInput.value;
  const index = oldClean ? current.lastIndexOf(oldClean) : -1;
  if (index < 0) {
    appendTranscript(nextClean, 0);
    return;
  }

  dom.transcriptInput.value =
    current.slice(0, index) + nextClean + current.slice(index + oldClean.length);
  state.flags = findTranscriptFlags(dom.transcriptInput.value);
  updateQuality();
}

async function startAudioMeter() {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    return;
  }

  try {
    state.audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.audioContext = new AudioContext();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 128;
    const source = state.audioContext.createMediaStreamSource(state.audioStream);
    source.connect(state.analyser);
    animateLevel();

    if (window.MediaRecorder) {
      state.mediaRecorder = new MediaRecorder(state.audioStream);
      state.mediaRecorder.start();
    }
  } catch {
    dom.speechState.textContent = "麦克风待授权";
  }
}

function stopAudioMeter() {
  cancelAnimationFrame(state.levelFrame);
  dom.levelBar.style.width = "0%";

  if (state.audioStream) {
    state.audioStream.getTracks().forEach((track) => track.stop());
  }
  if (state.audioContext) {
    state.audioContext.close().catch(() => {});
  }

  state.audioStream = null;
  state.audioContext = null;
  state.analyser = null;
}

function animateLevel() {
  if (!state.analyser) return;
  const data = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(data);
  const average = data.reduce((sum, value) => sum + value, 0) / data.length;
  const level = Math.min(100, Math.round(average * 1.7));
  dom.levelBar.style.width = `${level}%`;
  state.levelFrame = requestAnimationFrame(animateLevel);
}

function updateTimer() {
  const seconds = Math.floor((Date.now() - state.startedAt) / 1000);
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  dom.recordTime.textContent = `${mm}:${ss}`;
}

async function organizeCurrentText() {
  const text = dom.transcriptInput.value.trim();
  if (!text) {
    renderNotice("先留下一点内容。");
    return;
  }

  dom.organizeBtn.disabled = true;
  dom.organizeBtn.innerHTML = iconMarkup("loader-circle") + "整理中";
  if (window.lucide) window.lucide.createIcons();

  try {
    const webHints = dom.webToggle.checked ? await fetchWebHints(text) : [];
    const remote = await requestRemoteInsight(text, webHints);
    state.analysis = remote || createLocalInsight(text, webHints);
    state.flags = findTranscriptFlags(text);
    state.lastMarkdown = buildMarkdown(state.analysis, text);
    updateQuality();
    renderAnalysis();
    saveCurrentNote({ silent: true });
  } finally {
    dom.organizeBtn.disabled = false;
    dom.organizeBtn.innerHTML = iconMarkup("sparkles") + "整理成文档";
    if (window.lucide) window.lucide.createIcons();
  }
}

async function requestRemoteInsight(text, webHints) {
  if (window.AndroidAI?.analyze) {
    const nativeAnalysis = await requestNativeInsight(text, webHints);
    if (nativeAnalysis) return nativeAnalysis;
  }

  const endpoint = state.settings.endpoint;
  if (!endpoint) return null;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        webHints,
        language: state.settings.language || "zh-CN",
        model: state.settings.model || "deepseek-v4-pro",
        expectedSchema: {
          title: "string",
          summary: "string[]",
          polished: "string",
          actions: "string[]",
          questions: "string[]",
          tags: "string[]",
          webHints: "array",
        },
      }),
    });

    if (!response.ok) return null;
    const payload = await response.json();
    return normalizeRemoteAnalysis(payload, webHints);
  } catch {
    return null;
  }
}

function requestNativeInsight(text, webHints) {
  return new Promise((resolve) => {
    const callbackId = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      nativeAiCallbacks.delete(callbackId);
      resolve(null);
    }, NATIVE_AI_TIMEOUT_MS);

    nativeAiCallbacks.set(callbackId, (rawJson) => {
      window.clearTimeout(timer);
      try {
        const payload = JSON.parse(rawJson);
        resolve(normalizeRemoteAnalysis(payload, webHints));
      } catch {
        resolve(null);
      }
    });

    try {
      window.AndroidAI.analyze(
        JSON.stringify({
          text,
          webHints,
          language: state.settings.language || "zh-CN",
          model: state.settings.model || "deepseek-v4-pro",
        }),
        callbackId,
      );
    } catch {
      window.clearTimeout(timer);
      nativeAiCallbacks.delete(callbackId);
      resolve(null);
    }
  });
}

function normalizeRemoteAnalysis(payload, webHints) {
  if (!payload || typeof payload !== "object") return null;
  const analysis = payload.analysis || payload;
  if (!analysis.title || !analysis.polished) return null;

  return {
    title: String(analysis.title),
    createdAt: new Date().toISOString(),
    summary: asStringArray(analysis.summary).slice(0, 4),
    polished: String(analysis.polished),
    actions: asStringArray(analysis.actions).slice(0, 5),
    questions: asStringArray(analysis.questions).slice(0, 6),
    tags: asStringArray(analysis.tags).slice(0, 6),
    webHints: Array.isArray(analysis.webHints) ? analysis.webHints : webHints,
  };
}

function createLocalInsight(text, webHints) {
  const sentences = splitSentences(text);
  const keywords = extractKeywords(text);
  const lens = detectLens(text);
  const title = createTitle(sentences, keywords, lens);
  const summary = createSummary(sentences, lens);
  const polished = createPolishedDocument(text, sentences, lens, keywords);
  const actions = createActions(text, lens, keywords);
  const questions = createQuestions(text, lens, keywords, webHints);
  const tags = Array.from(new Set([lens.label, ...keywords.slice(0, 5)])).filter(Boolean);

  return {
    title,
    createdAt: new Date().toISOString(),
    summary,
    polished,
    actions,
    questions,
    tags,
    webHints,
  };
}

function splitSentences(text) {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[。！？!?；;])|[\n\r]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 1);
}

function extractKeywords(text) {
  const dictionary = [
    "自由",
    "焦虑",
    "意义",
    "长期主义",
    "创业",
    "产品",
    "用户",
    "设计",
    "语音",
    "记录",
    "文档",
    "总结",
    "联网",
    "资料",
    "问题",
    "答案",
    "思考",
    "写作",
    "学习",
    "关系",
    "沟通",
    "情绪",
    "自律",
    "目标",
    "效率",
    "AI",
    "商业",
    "增长",
    "选择",
    "复盘",
    "灵感",
    "健康",
    "习惯",
  ];
  const hits = dictionary.filter((word) => text.toLowerCase().includes(word.toLowerCase()));
  const latin = text.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) || [];
  const nounish = text.match(/[\u4e00-\u9fa5]{2,8}(?:项目|想法|问题|答案|文档|总结|资料|角度|感悟|记录|功能|体验|需求|判断|选择|行动|计划)/g) || [];
  const stop = new Set([
    "这个",
    "那个",
    "就是",
    "然后",
    "因为",
    "所以",
    "如果",
    "时候",
    "一个",
    "一种",
    "觉得",
    "可能",
    "其实",
    "不是",
    "可以",
    "需要",
    "关于",
    "今天",
    "我今天",
    "突然",
    "意识到",
    "很多",
    "新的",
  ]);
  const scored = [...latin, ...nounish]
    .map((word) => normalizeKeyword(word))
    .filter((word) => word.length > 1 && word.length <= 8 && !stop.has(word))
    .reduce((map, word) => map.set(word, (map.get(word) || 0) + 1), new Map());

  const ranked = [...scored.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([word]) => word);

  return Array.from(new Set([...hits, ...ranked])).slice(0, 8);
}

function normalizeKeyword(word) {
  return word
    .trim()
    .replace(/^(我|你|他|她|它|这|那|一个|一种|很多|新的|突然|今天|应该|可以|需要)+/g, "")
    .replace(/(开始的|起来|下来|出来)$/g, "");
}

function detectLens(text) {
  const lenses = [
    { label: "产品思考", words: ["产品", "用户", "需求", "体验", "功能", "市场", "增长", "软件"] },
    { label: "自我复盘", words: ["我", "感悟", "反思", "焦虑", "情绪", "成长", "选择", "意义"] },
    { label: "创作素材", words: ["写作", "表达", "故事", "灵感", "主题", "观点", "内容"] },
    { label: "行动计划", words: ["目标", "计划", "执行", "习惯", "效率", "自律", "任务"] },
    { label: "关系沟通", words: ["关系", "朋友", "家人", "沟通", "团队", "合作", "理解"] },
  ];

  const scored = lenses.map((lens) => ({
    ...lens,
    score: lens.words.reduce((sum, word) => sum + (text.includes(word) ? 1 : 0), 0),
  }));
  return scored.sort((a, b) => b.score - a.score)[0] || lenses[1];
}

function createTitle(sentences, keywords, lens) {
  const first = sentences[0]?.replace(/[。！？!?；;]$/g, "") || "";
  if (keywords.length >= 2) return `${keywords[0]}与${keywords[1]}的${lens.label}`;
  if (first.length > 4) return first.slice(0, 24);
  return "一条新的想法";
}

function createSummary(sentences, lens) {
  const first = sentences.slice(0, 2).map(trimPunctuation);
  const summary = first.length ? first : ["这条记录包含一个尚在形成中的想法。"];
  const lensLine = `当前更像是${lens.label}，适合继续追问动机、边界和下一步。`;
  return [...summary, lensLine].slice(0, 4);
}

function createPolishedDocument(text, sentences, lens, keywords) {
  const clean = sentences.length ? sentences.map(trimPunctuation).join("。") + "。" : text;
  const focus = keywords.length ? `这条想法围绕${keywords.slice(0, 3).join("、")}展开。` : "这条想法还需要继续提炼关键词。";
  const meaning =
    lens.label === "产品思考"
      ? "它的价值在于把真实使用场景、潜在需求和可交付功能连接起来。"
      : lens.label === "行动计划"
        ? "它的价值在于把模糊愿望推进到可观察、可复盘的行动。"
        : lens.label === "关系沟通"
          ? "它的价值在于帮助我分辨事实、感受和真正想表达的请求。"
          : "它的价值在于捕捉一个尚未完全成形、但值得继续展开的判断。";

  return `${focus}\n\n整理后的核心表达：${clean}\n\n${meaning}`;
}

function createActions(text, lens, keywords) {
  const key = keywords[0] || "这个想法";
  const base = [
    `用一句话重写${key}的核心判断。`,
    "写下一个反例，检查这个想法在哪些情况下不成立。",
    "把下一步缩小到一个今天能完成的动作。",
  ];

  if (lens.label === "产品思考") {
    base.unshift("列出一个具体用户、一个触发场景和一个痛点证据。");
  }
  if (lens.label === "自我复盘") {
    base.unshift("区分这条感悟里的事实、情绪和解释。");
  }
  if (text.length < 40) {
    base.push("补充一个真实例子，让文档更可判断。");
  }
  return base.slice(0, 5);
}

function createQuestions(text, lens, keywords, webHints) {
  const key = keywords[0] || "这个想法";
  const questions = [
    `${key}背后真正想解决的问题是什么？`,
    "如果把它推到相反方向，会得到什么结论？",
    "它和我最近反复出现的主题有什么关系？",
    "哪些证据会让我改变这个判断？",
  ];

  if (lens.label === "产品思考") {
    questions.push("这个想法能否变成一个最小可验证功能？");
  }
  if (webHints.length) {
    questions.push(`从“${webHints[0].title}”这个概念看，它还有哪条分支？`);
  }
  return questions.slice(0, 6);
}

async function fetchWebHints(text) {
  const terms = extractKeywords(text).slice(0, 2);
  const hints = [];

  for (const term of terms) {
    try {
      const url = `https://zh.wikipedia.org/w/api.php?action=opensearch&origin=*&format=json&limit=3&namespace=0&search=${encodeURIComponent(term)}`;
      const response = await fetch(url);
      if (!response.ok) continue;
      const [, titles, descriptions, links] = await response.json();
      titles.forEach((title, index) => {
        hints.push({
          title,
          description: descriptions[index] || "相关概念",
          url: links[index],
          source: "Wikipedia",
        });
      });
    } catch {
      continue;
    }
  }

  return dedupeBy(hints, "title").slice(0, 5);
}

function findTranscriptFlags(text) {
  const flags = [];
  const fragments = splitSentences(text);
  const uncertainWords = ["呃", "嗯", "那个", "就是就是", "可能可能", "听不清", "不知道"];

  uncertainWords.forEach((word) => {
    if (text.includes(word)) flags.push(`可能含口头语：${word}`);
  });

  fragments.forEach((fragment) => {
    if (fragment.length > 70 && !/[，。！？；,.!?;]/.test(fragment)) {
      flags.push("长句缺少断句");
    }
  });

  const repeats = text.match(/([\u4e00-\u9fa5]{2,4})\1/g) || [];
  repeats.slice(0, 2).forEach((repeat) => flags.push(`疑似重复：${repeat}`));

  return Array.from(new Set(flags)).slice(0, 6);
}

function updateQuality() {
  if (!state.confidenceSamples.length) {
    dom.confidenceValue.textContent = "--";
  } else {
    const average = state.confidenceSamples.reduce((sum, item) => sum + item, 0) / state.confidenceSamples.length;
    dom.confidenceValue.textContent = `${Math.round(average * 100)}%`;
  }
  dom.flagCount.textContent = String(state.flags.length);
}

function renderAnalysis() {
  if (!state.analysis) {
    renderEmptyDocument();
    return;
  }

  if (state.activeTab === "summary") {
    renderSummary(state.analysis);
    return;
  }
  if (state.activeTab === "expand") {
    renderExpansion(state.analysis);
    return;
  }
  renderDocument(state.analysis);
}

function renderDocument(analysis) {
  dom.documentView.innerHTML = `
    <h1 class="doc-title">${escapeHtml(analysis.title)}</h1>
    <p class="doc-date">${formatDate(analysis.createdAt)}</p>
    <div class="tag-row">${analysis.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>
    <section class="doc-block">
      <h3>整理稿</h3>
      ${paragraphs(analysis.polished)}
    </section>
    <section class="doc-block">
      <h3>原始记录</h3>
      ${paragraphs(dom.transcriptInput.value.trim())}
    </section>
  `;
}

function renderSummary(analysis) {
  dom.documentView.innerHTML = `
    <h1 class="doc-title">${escapeHtml(analysis.title)}</h1>
    <section class="doc-block">
      <h3>摘要</h3>
      <ul>${analysis.summary.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </section>
    <section class="doc-block">
      <h3>行动</h3>
      <ol>${analysis.actions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>
    </section>
    ${
      state.flags.length
        ? `<section class="doc-block"><h3>校对</h3><ul>${state.flags.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>`
        : ""
    }
  `;
}

function renderExpansion(analysis) {
  const links = analysis.webHints
    .map(
      (hint) => `
      <li>
        <a href="${escapeAttribute(hint.url)}" target="_blank" rel="noreferrer">${escapeHtml(hint.title)}</a>
        <p>${escapeHtml(hint.description || hint.source || "相关资料")}</p>
      </li>`,
    )
    .join("");

  dom.documentView.innerHTML = `
    <h1 class="doc-title">${escapeHtml(analysis.title)}</h1>
    <section class="doc-block">
      <h3>发散问题</h3>
      <ol>${analysis.questions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>
    </section>
    <section class="doc-block">
      <h3>相关概念</h3>
      ${links ? `<ul>${links}</ul>` : "<p>暂无联网结果。</p>"}
    </section>
  `;
}

function renderEmptyDocument() {
  dom.documentView.innerHTML = `
    <div class="empty-state">
      ${iconMarkup("file-text")}
      <p>等待整理</p>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();
}

function renderNotice(message) {
  dom.documentView.innerHTML = `
    <div class="empty-state">
      ${iconMarkup("message-circle-warning")}
      <p>${escapeHtml(message)}</p>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();
}

function saveCurrentNote(options = {}) {
  const transcript = dom.transcriptInput.value.trim();
  if (!transcript && !state.analysis) {
    if (!options.silent) renderNotice("没有可保存的内容。");
    return;
  }

  const existingIndex = state.notes.findIndex((note) => note.id === state.activeNoteId);
  const note = {
    id: state.activeNoteId || crypto.randomUUID(),
    title: state.analysis?.title || createTitle(splitSentences(transcript), extractKeywords(transcript), detectLens(transcript)),
    transcript,
    analysis: state.analysis,
    flags: state.flags,
    updatedAt: new Date().toISOString(),
    createdAt: existingIndex >= 0 ? state.notes[existingIndex].createdAt : new Date().toISOString(),
  };

  if (existingIndex >= 0) {
    state.notes.splice(existingIndex, 1, note);
  } else {
    state.notes.unshift(note);
  }
  state.activeNoteId = note.id;
  state.notes = state.notes.slice(0, 80);
  writeStore(STORE_KEY, state.notes);
  renderNotes();

  if (!options.silent) renderNotice("已保存。");
}

function renderNotes() {
  dom.noteList.innerHTML = "";
  dom.noteCount.textContent = String(state.notes.length);

  if (!state.notes.length) {
    dom.noteList.innerHTML = `<div class="empty-state"><p>暂无记录</p></div>`;
    return;
  }

  const template = $("#noteTemplate");
  state.notes.forEach((note) => {
    const node = template.content.firstElementChild.cloneNode(true);
    node.classList.toggle("active", note.id === state.activeNoteId);
    node.querySelector(".note-title").textContent = note.title || "未命名记录";
    node.querySelector(".note-meta").textContent = `${formatDate(note.updatedAt)} · ${note.transcript.length}字`;
    node.addEventListener("click", () => loadNote(note.id));
    dom.noteList.appendChild(node);
  });
}

function loadNote(id) {
  const note = state.notes.find((item) => item.id === id);
  if (!note) return;

  state.activeNoteId = note.id;
  state.analysis = note.analysis;
  state.flags = note.flags || findTranscriptFlags(note.transcript);
  dom.transcriptInput.value = note.transcript || "";
  state.lastMarkdown = note.analysis ? buildMarkdown(note.analysis, note.transcript) : "";
  updateQuality();
  renderNotes();
  renderAnalysis();
}

function clearCurrent() {
  stopRecording();
  state.activeNoteId = null;
  state.analysis = null;
  state.flags = [];
  state.confidenceSamples = [];
  state.lastMarkdown = "";
  dom.transcriptInput.value = "";
  dom.recordTime.textContent = "00:00";
  dom.speechState.textContent = "待机";
  dom.recordLabel.textContent = "开始记录";
  updateQuality();
  renderNotes();
  renderEmptyDocument();
}

function exportMarkdown() {
  const text = dom.transcriptInput.value.trim();
  const markdown = state.lastMarkdown || (state.analysis ? buildMarkdown(state.analysis, text) : `# 语音记录\n\n${text}`);
  if (!markdown.trim()) {
    renderNotice("没有可导出的内容。");
    return;
  }

  const name = sanitizeFileName(state.analysis?.title || "voice-insight");
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

function buildMarkdown(analysis, rawText) {
  const web = analysis.webHints
    .map((hint) => `- [${hint.title}](${hint.url}) - ${hint.description || hint.source || ""}`)
    .join("\n");

  return `# ${analysis.title}

${formatDate(analysis.createdAt)}

## 摘要
${analysis.summary.map((item) => `- ${item}`).join("\n")}

## 整理稿
${analysis.polished}

## 行动
${analysis.actions.map((item) => `- ${item}`).join("\n")}

## 发散问题
${analysis.questions.map((item) => `- ${item}`).join("\n")}

## 相关概念
${web || "- 暂无"}

## 原始记录
${rawText}
`;
}

function updateConnectionPill() {
  const endpoint =
    window.AndroidAI?.analyze || state.settings.endpoint || state.settings.apiKeySaved ? "AI接口" : "本地优先";
  const web = dom.webToggle.checked ? "+联网" : "";
  dom.connectionPill.textContent = `${endpoint}${web}`;
}

function loadNotes() {
  return readStore(STORE_KEY, []);
}

function loadSettings() {
  return readStore(SETTINGS_KEY, {});
}

function saveSettings() {
  writeStore(SETTINGS_KEY, state.settings);
}

function readStore(key, fallback) {
  try {
    const raw = window.AndroidVault?.get ? window.AndroidVault.get(key) : localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeStore(key, value) {
  const raw = JSON.stringify(value);
  try {
    if (window.AndroidVault?.put) {
      window.AndroidVault.put(key, raw);
      return;
    }
    localStorage.setItem(key, raw);
  } catch {
    localStorage.setItem(key, raw);
  }
}

function saveSecret(key, value) {
  try {
    if (window.AndroidVault?.put) {
      window.AndroidVault.put(key, value);
      return;
    }
    sessionStorage.setItem(key, value);
  } catch {
    // Web preview keeps secrets in memory/session only.
  }
}

function speechErrorLabel(error) {
  const labels = {
    "no-speech": "未检测到语音",
    "audio-capture": "麦克风不可用",
    "not-allowed": "麦克风未授权",
    network: "语音网络异常",
  };
  return labels[error] || "语音已暂停";
}

function cleanTranscript(text) {
  return text.replace(/\s+/g, "").replace(/([。！？；])+/g, "$1");
}

function needsSeparator(text) {
  return text && !/[。！？!?；;，,]$/.test(text);
}

function trimPunctuation(text) {
  return text.replace(/[。！？!?；;]+$/g, "");
}

function paragraphs(text) {
  return text
    .split(/\n{2,}/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => `<p>${escapeHtml(item).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

function iconMarkup(name) {
  return `<i data-lucide="${name}"></i>`;
}

function asStringArray(value) {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === "string") return value.split(/\n|；|;/).map((item) => item.trim()).filter(Boolean);
  return [];
}

function dedupeBy(items, key) {
  const seen = new Set();
  return items.filter((item) => {
    const value = item[key];
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value ? new Date(value) : new Date());
}

function sanitizeFileName(value) {
  return value.replace(/[\\/:*?"<>|]/g, "-").slice(0, 48);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value || "#");
}
