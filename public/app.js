const storageApi = window.VoiceFlowStorage;
const stores = storageApi.getBrowserStores(window);
const localStore = stores.local;
const sessionStore = stores.session;
const accessKeyInput = document.querySelector("#access-key");
const recordButton = document.querySelector("#record-button");
const recordButtonLabel = document.querySelector("#record-button-label");
const recordingStatus = document.querySelector("#recording-status");
const recordingTime = document.querySelector("#recording-time");
const fileInput = document.querySelector("#audio-file");
const dropZone = document.querySelector("#drop-zone");
const processingPanel = document.querySelector("#processing");
const processingDetail = document.querySelector("#processing-detail");
const errorMessage = document.querySelector("#error-message");
const downloadAudio = document.querySelector("#download-audio");
const outputSection = document.querySelector("#output-section");
const outputText = document.querySelector("#output-text");
const resultMeta = document.querySelector("#result-meta");
const copyButton = document.querySelector("#copy-button");
const saveMode = document.querySelector("#save-mode");
const changesText = document.querySelector("#changes-text");
const toast = document.querySelector("#toast");

const ACCESS_KEY = "voiceflow.access-key.v1";
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const MAX_RECORDING_MS = 10 * 60 * 1000;
let currentResult = null;
let recorder = null;
let mediaStream = null;
let recordingTimer = null;
let recordingStartedAt = 0;
let processing = false;
let stoppingRecording = false;
let recordingFailed = false;
let toastTimer = null;
let rejectedAudioUrl = null;

accessKeyInput.value = sessionStore.getItem(ACCESS_KEY) || "";
accessKeyInput.addEventListener("input", () => {
  sessionStore.setItem(ACCESS_KEY, accessKeyInput.value);
});

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error-toast", isError);
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

function offerAudio(audio) {
  if (rejectedAudioUrl) {
    URL.revokeObjectURL(rejectedAudioUrl);
    rejectedAudioUrl = null;
  }
  if (!audio) {
    downloadAudio.hidden = true;
    downloadAudio.removeAttribute("href");
    return;
  }
  const mime = resolveMimeType(audio);
  const extension = {
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/webm": "webm",
  }[mime] || "audio";
  rejectedAudioUrl = URL.createObjectURL(audio);
  downloadAudio.href = rejectedAudioUrl;
  downloadAudio.download = `voiceflow-unprocessed.${extension}`;
  downloadAudio.hidden = false;
}

function showError(message, audio = null) {
  errorMessage.textContent = message;
  errorMessage.hidden = !message;
  offerAudio(message ? audio : null);
}

function updateSaveMode() {
  const { saveContent } = storageApi.getSettings(localStore);
  saveMode.textContent = saveContent
    ? "点复制会保存整理初稿与当前编辑稿；可在设置页导出或清除。"
    : "当前为不保存模式，点复制不会写入新的修改对。";
}

function isRecording() {
  return Boolean(recorder && recorder.state === "recording");
}

function formatDuration(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function updateControls() {
  const recording = isRecording();
  const busy = processing || stoppingRecording || recording;
  recordButton.disabled = processing || stoppingRecording;
  fileInput.disabled = busy;
  dropZone.classList.toggle("is-disabled", busy);
  dropZone.setAttribute("aria-disabled", String(busy));
  copyButton.disabled = processing || stoppingRecording || !currentResult;
  outputText.readOnly = processing || stoppingRecording;
  recordButton.classList.toggle("is-recording", recording);
  recordButtonLabel.textContent = recording ? "结束并整理" : "开始录音";
  if (stoppingRecording) {
    recordingStatus.textContent = "正在结束录音…";
  } else if (recording) {
    recordingStatus.textContent = "录音中";
  } else if (!processing) {
    recordingStatus.textContent = "点击开始，再点一次结束并整理";
    recordingTime.textContent = "";
  }
}

function stopMediaTracks() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
}

function requireAccessKey(audio = null) {
  if (accessKeyInput.value.trim()) {
    return true;
  }
  showError(audio ? "请先输入访问口令；已选或已录音频可下载保留。" : "请先输入访问口令。", audio);
  accessKeyInput.focus();
  return false;
}

async function getMicrophoneStream() {
  let timedOut = false;
  let timer = null;
  const request = navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  request.then((stream) => {
    if (timedOut) {
      stream.getTracks().forEach((track) => track.stop());
    }
  }).catch(() => {});
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const error = new Error("麦克风启动超时");
      error.name = "TimeoutError";
      reject(error);
    }, 30000);
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function stopActiveRecording() {
  if (!isRecording() || stoppingRecording) {
    return;
  }
  stoppingRecording = true;
  updateControls();
  recorder.stop();
}

async function startRecording() {
  showError("");
  if (processing || stoppingRecording || isRecording()) {
    return;
  }
  if (!requireAccessKey()) {
    return;
  }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    showError("当前浏览器不支持录音，请改用最新版 Safari、Chrome 或 Edge，或直接上传音频。");
    return;
  }
  processing = true;
  updateControls();
  try {
    mediaStream = await getMicrophoneStream();
    const candidates = ["audio/webm;codecs=opus", "audio/mp4"];
    const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recordingFailed = false;
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) {
        chunks.push(event.data);
      }
    });
    recorder.addEventListener("error", () => {
      recordingFailed = true;
      stopActiveRecording();
    });
    recorder.addEventListener("stop", async () => {
      clearInterval(recordingTimer);
      stopMediaTracks();
      const audio = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      const failed = recordingFailed;
      recorder = null;
      stoppingRecording = false;
      updateControls();
      if (failed) {
        processing = false;
        updateControls();
        showError("录音未能完成，可下载已录部分后重试。", audio);
        return;
      }
      await processAudio(audio);
    }, { once: true });
    recorder.start(250);
    recordingStartedAt = Date.now();
    recordingTime.textContent = " 00:00";
    recordingTimer = setInterval(() => {
      const elapsed = Date.now() - recordingStartedAt;
      recordingTime.textContent = ` ${formatDuration(elapsed)}`;
      if (elapsed >= MAX_RECORDING_MS) {
        stopActiveRecording();
      }
    }, 1000);
  } catch (error) {
    stopMediaTracks();
    recorder = null;
    const denied = error && (error.name === "NotAllowedError" || error.name === "SecurityError");
    const timedOut = error && error.name === "TimeoutError";
    showError(denied
      ? "没有获得麦克风权限。请在浏览器地址栏中允许麦克风，或改为上传音频。"
      : timedOut
        ? "麦克风启动超时，请检查权限或改为上传音频。"
        : "无法启动录音，请检查麦克风后重试。");
  } finally {
    processing = false;
    updateControls();
  }
}

function resolveMimeType(file) {
  const browserType = String(file.type || "").split(";", 1)[0].trim().toLowerCase();
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  const extensionTypes = {
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    aac: "audio/aac",
    ogg: "audio/ogg",
    flac: "audio/flac",
    webm: "audio/webm",
  };
  const genericTypes = new Set(["", "application/octet-stream", "video/mp4", "video/webm"]);
  if (genericTypes.has(browserType) && extensionTypes[extension]) {
    return extensionTypes[extension];
  }
  return browserType || extensionTypes[extension] || "application/octet-stream";
}

function blobToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}

async function processAudio(audio) {
  showError("");
  if (processing || stoppingRecording || isRecording()) {
    showError("请先结束当前录音，或等待本次整理完成。");
    return;
  }
  if (!audio.size) {
    showError("没有录到声音，请重试。");
    return;
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    showError("音频超过 3 MB，请剪短后再试；也可以下载这段音频。", audio);
    return;
  }
  if (!requireAccessKey(audio)) {
    return;
  }

  const names = storageApi.getNames(localStore, sessionStore);
  if (names.length > 20000) {
    showError("名单超过 20000 字，请先在设置页缩短。");
    return;
  }
  processing = true;
  processingPanel.hidden = false;
  processingDetail.textContent = "识别语音，再按名单和整理规则纠错";
  updateControls();
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65000);

  try {
    const encodedAudio = blobToBase64(await audio.arrayBuffer());
    const response = await fetch("/api/transcribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-voiceflow-access": accessKeyInput.value.trim(),
      },
      body: JSON.stringify({
        audio: encodedAudio,
        mimeType: resolveMimeType(audio),
        names,
      }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        accessKeyInput.focus();
      }
      throw new Error(result.error || "处理失败，请稍后重试。");
    }
    if (typeof result.text !== "string" || !result.text.trim()) {
      throw new Error("整理结果为空，请重试。");
    }
    currentResult = { original: result.text, changes: String(result.changes || "无修改") };
    outputText.value = result.text;
    changesText.textContent = currentResult.changes;
    outputSection.hidden = false;
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    const namesStatus = names.trim() ? "已使用设置中的名单" : "未设置名单，使用通用整理规则";
    resultMeta.textContent = `${seconds} 秒完成 · ${namesStatus} · 可直接编辑`;
    updateSaveMode();
  } catch (error) {
    showError(error && error.name === "AbortError" ? "处理超时，请换一段较短的录音再试。" : error.message, audio);
  } finally {
    clearTimeout(timeout);
    processing = false;
    processingPanel.hidden = true;
    updateControls();
  }
}

function legacyCopy(text) {
  outputText.focus();
  outputText.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  outputText.setSelectionRange(text.length, text.length);
  return copied;
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      if (legacyCopy(text)) {
        return;
      }
      throw new Error("浏览器未允许复制，请手动选择文字复制。");
    }
  }
  if (!legacyCopy(text)) {
    throw new Error("浏览器未允许复制，请手动选择文字复制。");
  }
}

recordButton.addEventListener("click", () => {
  if (isRecording()) {
    stopActiveRecording();
  } else if (!processing && !stoppingRecording) {
    startRecording();
  }
});

fileInput.addEventListener("change", () => {
  const [file] = fileInput.files;
  fileInput.value = "";
  if (file) {
    processAudio(file);
  }
});

dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (!processing && !stoppingRecording && !isRecording()) {
    dropZone.classList.add("is-dragging");
  }
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("is-dragging"));
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("is-dragging");
  const [file] = event.dataTransfer.files;
  if (file) {
    processAudio(file);
  }
});

copyButton.addEventListener("click", async () => {
  if (!currentResult || processing || stoppingRecording) {
    return;
  }
  try {
    await copyText(outputText.value);
  } catch (error) {
    showToast(error.message || "复制失败，请手动复制。", true);
    return;
  }
  try {
    const saved = storageApi.appendPair(
      localStore,
      currentResult.original,
      outputText.value,
      currentResult.changes,
    );
    if (!saved.saved) {
      showToast("已复制，本次未保存");
    } else if (!saved.persistent) {
      showToast("已复制；修改对仅暂存于本页，浏览器未允许持久保存。", true);
    } else {
      showToast(`已复制，并保存第 ${saved.count} 组修改对`);
    }
  } catch {
    showToast("已复制，但修改对未能保存。", true);
  }
});

window.addEventListener("beforeunload", stopMediaTracks);
updateSaveMode();
updateControls();
