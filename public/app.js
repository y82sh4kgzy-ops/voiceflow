const storageApi = window.VoiceFlowStorage;
const stores = storageApi.getBrowserStores(window);
const localStore = stores.local;
const sessionStore = stores.session;
const accessForm = document.querySelector("#access-form");
const accessKeyInput = document.querySelector("#access-key");
const accessMessage = document.querySelector("#access-message");
const verifyKeyButton = document.querySelector("#verify-key");
const verifyKeyLabel = document.querySelector("#verify-key-label");
const verifySpinner = document.querySelector("#verify-spinner");
const verifiedPill = document.querySelector("#verified-pill");
const changeKeyButton = document.querySelector("#change-key");
const workbench = document.querySelector("#drop-zone");
const recordButton = document.querySelector("#record-button");
const recordButtonLabel = document.querySelector("#record-button-label");
const recordingStatus = document.querySelector("#recording-status");
const recordingAnnouncement = document.querySelector("#recording-announcement");
const recordingTime = document.querySelector("#recording-time");
const waveformCanvas = document.querySelector("#waveform-canvas");
const fileInput = document.querySelector("#audio-file");
const filePill = document.querySelector("#file-pill");
const uploadError = document.querySelector("#upload-error");
const processingPanel = document.querySelector("#processing");
const processingSteps = {
  transcribing: document.querySelector("#step-transcribing"),
  correcting: document.querySelector("#step-correcting"),
};
const cancelButton = document.querySelector("#cancel-button");
const failureCard = document.querySelector("#failure-card");
const failureTitle = document.querySelector("#failure-title");
const errorMessage = document.querySelector("#error-message");
const retryButton = document.querySelector("#retry-button");
const downloadAudio = document.querySelector("#download-audio");
const outputSection = document.querySelector("#output-section");
const resultTitle = document.querySelector("#result-title");
const outputText = document.querySelector("#output-text");
const resultMeta = document.querySelector("#result-meta");
const copyButton = document.querySelector("#copy-button");
const copyStatus = document.querySelector("#copy-status");
const saveMode = document.querySelector("#save-mode");
const changesToggle = document.querySelector("#changes-toggle");
const changesCount = document.querySelector("#changes-count");
const changesList = document.querySelector("#changes-list");
const dragOverlay = document.querySelector("#drag-overlay");
const toast = document.querySelector("#toast");

const ACCESS_KEY = "voiceflow.access-key.v1";
const VERIFIED_ACCESS_KEY = "voiceflow.verified-access.v1";
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const RECORDING_STOP_BYTES = MAX_AUDIO_BYTES - 256 * 1024;
const MAX_RECORDING_MS = 10 * 60 * 1000;
const UPLOAD_EXTENSIONS = new Set(["m4a", "mp3", "wav", "aac", "ogg", "flac", "webm"]);
const UPLOAD_MIME_TYPES = new Set(["audio/mp4", "audio/m4a", "audio/mpeg", "audio/wav", "audio/aac", "audio/ogg", "audio/flac", "audio/webm"]);
const MIME_ALIASES = {
  "audio/x-m4a": "audio/mp4",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "application/ogg": "audio/ogg",
  "audio/x-flac": "audio/flac",
};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const mobileLayout = window.matchMedia("(max-width: 780px)");
const waveformContext = waveformCanvas.getContext("2d");
const WAVEFORM_BARS = 44;
let accessVerified = false;
let verifyingAccess = false;
let currentResult = null;
let activeAudio = null;
let recorder = null;
let mediaStream = null;
let recordingTimer = null;
let recordingStartedAt = 0;
let recordingStopReason = "";
let recordingFailed = false;
let startingRecording = false;
let stoppingRecording = false;
let processing = false;
let processingStatusText = "";
let activeController = null;
let cancelRequested = false;
let requestTimedOut = false;
let failureStage = "上传音频";
let toastTimer = null;
let copyTimer = null;
let copying = false;
let downloadAudioUrl = null;
let dragDepth = 0;
let audioContext = null;
let audioSource = null;
let analyser = null;
let waveFrame = null;
let waveFreezeTimer = null;
let waveformLevels = new Array(WAVEFORM_BARS).fill(0);

accessKeyInput.value = sessionStore.getItem(ACCESS_KEY) || "";
accessVerified = Boolean(accessKeyInput.value && sessionStore.getItem(VERIFIED_ACCESS_KEY) === accessKeyInput.value);

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle("error-toast", isError);
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

function readableError(error, fallback = "处理失败，请稍后重试。") {
  const message = error && typeof error.message === "string" ? error.message : "";
  if (/[一-鿿]/.test(message)) {
    return message;
  }
  if (error instanceof TypeError) {
    return "网络连接失败，请检查网络后重试。";
  }
  return fallback;
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function canonicalMimeType(value) {
  const normalized = String(value || "").split(";", 1)[0].trim().toLowerCase();
  return MIME_ALIASES[normalized] || normalized;
}

function resolveMimeType(file) {
  const browserType = canonicalMimeType(file.type);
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

function extensionForMime(mime) {
  return {
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/aac": "aac",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/webm": "webm",
  }[canonicalMimeType(mime)] || "audio";
}

function recordingFileName(mime) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `voiceflow-recording-${stamp}.${extensionForMime(mime)}`;
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatProcessingDuration(milliseconds) {
  const seconds = Math.max(.1, milliseconds / 1000);
  return `${seconds.toFixed(1).replace(/\.0$/, "")} 秒`;
}

function setAccessMessage(message, isError = false) {
  accessMessage.textContent = message;
  accessMessage.classList.toggle("is-error", isError);
  accessMessage.setAttribute("role", isError ? "alert" : "status");
  accessKeyInput.setAttribute("aria-invalid", String(isError));
}

function isRecording() {
  return Boolean(recorder && recorder.state === "recording");
}

function updateControls() {
  const recording = isRecording();
  const busy = processing || startingRecording || stoppingRecording || recording;
  const locked = !accessVerified || verifyingAccess || busy;
  accessForm.hidden = accessVerified;
  verifiedPill.hidden = !accessVerified;
  verifyKeyButton.disabled = verifyingAccess || busy || !accessKeyInput.value.trim();
  verifyKeyLabel.textContent = verifyingAccess ? "验证中…" : "验证";
  verifySpinner.hidden = !verifyingAccess;
  accessKeyInput.readOnly = verifyingAccess || busy;
  changeKeyButton.disabled = busy;
  recordButton.disabled = !accessVerified || verifyingAccess || processing || startingRecording || stoppingRecording;
  recordButton.classList.toggle("is-recording", recording);
  recordButton.setAttribute("aria-pressed", String(recording));
  recordButtonLabel.textContent = recording ? "结束并整理" : "开始录音";
  fileInput.disabled = locked;
  workbench.classList.toggle("is-locked", !accessVerified || verifyingAccess);
  workbench.classList.toggle("is-busy", busy);
  cancelButton.disabled = !processing;
  retryButton.disabled = !accessVerified || processing;
  copyButton.disabled = processing || copying || !currentResult;

  if (verifyingAccess) {
    recordingStatus.textContent = "正在验证访问口令";
  } else if (!accessVerified) {
    recordingStatus.textContent = "请输入访问口令以继续";
  } else if (startingRecording) {
    recordingStatus.textContent = "正在请求麦克风权限…";
  } else if (stoppingRecording) {
    recordingStatus.textContent = "正在结束录音…";
  } else if (recording) {
    recordingStatus.textContent = "正在录音，再次点击结束并整理";
  } else if (processing) {
    recordingStatus.textContent = processingStatusText;
  } else if (failureCard.hidden === false) {
    recordingStatus.textContent = "本次整理未完成，可重试或上传其他音频";
  } else if (currentResult) {
    recordingStatus.textContent = "整理完成，结果可以编辑和复制";
  } else {
    recordingStatus.textContent = "点击开始录音，或上传已有音频";
  }
}

async function verifyAccessKey() {
  const key = accessKeyInput.value.trim();
  if (!key || verifyingAccess || processing || isRecording()) {
    return;
  }
  verifyingAccess = true;
  setAccessMessage("正在验证，请稍候…");
  updateControls();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let focusAndSelect = false;
  try {
    const response = await fetch("/api/transcribe?verify=1", {
      method: "POST",
      headers: { "x-voiceflow-access": key },
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.verified !== true) {
      throw new Error(result.error || "口令验证失败，请重试。");
    }
    accessVerified = true;
    sessionStore.setItem(ACCESS_KEY, accessKeyInput.value);
    sessionStore.setItem(VERIFIED_ACCESS_KEY, accessKeyInput.value);
    setAccessMessage("口令已验证");
    showToast("口令已验证");
  } catch (error) {
    accessVerified = false;
    sessionStore.removeItem(VERIFIED_ACCESS_KEY);
    setAccessMessage(error && error.name === "AbortError" ? "验证超时，请检查网络后重试。" : readableError(error, "口令验证失败，请重试。"), true);
    focusAndSelect = true;
  } finally {
    clearTimeout(timeout);
    verifyingAccess = false;
    updateControls();
    if (focusAndSelect) {
      accessKeyInput.focus();
      accessKeyInput.select();
    }
  }
}

function markAccessUnverified(message) {
  accessVerified = false;
  sessionStore.removeItem(VERIFIED_ACCESS_KEY);
  setAccessMessage(message, true);
}

accessForm.addEventListener("submit", (event) => {
  event.preventDefault();
  verifyAccessKey();
});

accessKeyInput.addEventListener("input", () => {
  accessVerified = false;
  sessionStore.setItem(ACCESS_KEY, accessKeyInput.value);
  sessionStore.removeItem(VERIFIED_ACCESS_KEY);
  setAccessMessage(accessKeyInput.value.trim() ? "点击验证以解锁录音和上传" : "请输入访问口令以继续");
  updateControls();
});

changeKeyButton.addEventListener("click", () => {
  accessVerified = false;
  sessionStore.removeItem(VERIFIED_ACCESS_KEY);
  setAccessMessage("修改口令后请重新验证");
  updateControls();
  accessKeyInput.focus();
  accessKeyInput.select();
});

function offerAudio(audio) {
  if (downloadAudioUrl) {
    URL.revokeObjectURL(downloadAudioUrl);
    downloadAudioUrl = null;
  }
  if (!audio || !audio.blob) {
    downloadAudio.hidden = true;
    downloadAudio.removeAttribute("href");
    return;
  }
  downloadAudioUrl = URL.createObjectURL(audio.blob);
  downloadAudio.href = downloadAudioUrl;
  downloadAudio.download = audio.name || `voiceflow-unprocessed.${extensionForMime(resolveMimeType(audio.blob))}`;
  downloadAudio.hidden = false;
}

function clearResult() {
  clearTimeout(copyTimer);
  currentResult = null;
  outputText.value = "";
  outputSection.hidden = true;
  copyButton.textContent = "复制文字";
  copyStatus.textContent = "";
}

function hideFailure() {
  failureCard.hidden = true;
  errorMessage.textContent = "";
  offerAudio(null);
}

function showFailure(message, audio = null, options = {}) {
  if (!options.preserveResult) {
    clearResult();
  }
  processingPanel.hidden = true;
  filePill.hidden = true;
  failureTitle.textContent = options.title || "整理失败";
  errorMessage.textContent = options.stage === false ? message : `${failureStage}失败：${message}`;
  failureCard.hidden = false;
  retryButton.hidden = options.retry === false;
  offerAudio(audio);
  requestAnimationFrame(() => {
    failureCard.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
    failureCard.focus({ preventScroll: true });
  });
}

function requireVerifiedAccess() {
  if (accessVerified) {
    return true;
  }
  setAccessMessage("请先验证访问口令。", true);
  updateControls();
  accessKeyInput.focus();
  return false;
}

function confirmReplaceUncopiedResult() {
  if (!currentResult || !currentResult.needsCopy) {
    return true;
  }
  return window.confirm("当前结果有尚未复制的修改，继续会覆盖这些修改。确定开始新的整理吗？");
}

function drawWaveform(levels = null) {
  const width = waveformCanvas.clientWidth;
  const height = waveformCanvas.clientHeight;
  if (!width || !height) {
    return;
  }
  waveformContext.clearRect(0, 0, width, height);
  const spacing = (width - 4) / (WAVEFORM_BARS - 1);
  waveformContext.lineWidth = 4;
  waveformContext.lineCap = "round";
  waveformContext.strokeStyle = levels ? "#236D39" : "#B8C5B5";
  for (let index = 0; index < WAVEFORM_BARS; index += 1) {
    const x = index * spacing + 2;
    const barHeight = levels ? Math.max(2, Math.min(height - 8, levels[index] * (height - 8))) : 2;
    waveformContext.beginPath();
    waveformContext.moveTo(x, (height - barHeight) / 2);
    waveformContext.lineTo(x, (height + barHeight) / 2);
    waveformContext.stroke();
  }
}

function resizeWaveform() {
  const ratio = window.devicePixelRatio || 1;
  const width = waveformCanvas.clientWidth;
  const height = waveformCanvas.clientHeight;
  waveformCanvas.width = Math.max(1, Math.round(width * ratio));
  waveformCanvas.height = Math.max(1, Math.round(height * ratio));
  waveformContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawWaveform();
}

function stopLevelMeter(freeze = true) {
  if (waveFrame) {
    cancelAnimationFrame(waveFrame);
    waveFrame = null;
  }
  if (audioSource) {
    audioSource.disconnect();
    audioSource = null;
  }
  analyser = null;
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
  clearTimeout(waveFreezeTimer);
  if (freeze) {
    waveFreezeTimer = setTimeout(() => drawWaveform(), 400);
  } else {
    drawWaveform();
  }
}

function startLevelMeter(stream) {
  clearTimeout(waveFreezeTimer);
  waveformLevels = new Array(WAVEFORM_BARS).fill(0);
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    drawWaveform();
    return;
  }
  try {
    audioContext = new AudioContextClass();
    audioSource = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = .55;
    audioSource.connect(analyser);
    audioContext.resume().catch(() => {});
    const samples = new Uint8Array(analyser.fftSize);
    let lastDraw = 0;
    const draw = (timestamp) => {
      if (!analyser || !isRecording()) {
        return;
      }
      if (reducedMotion.matches && timestamp - lastDraw < 100) {
        waveFrame = requestAnimationFrame(draw);
        return;
      }
      lastDraw = timestamp;
      analyser.getByteTimeDomainData(samples);
      const bucketSize = Math.floor(samples.length / WAVEFORM_BARS);
      for (let index = 0; index < WAVEFORM_BARS; index += 1) {
        let peak = 0;
        const start = index * bucketSize;
        for (let offset = start; offset < start + bucketSize; offset += 1) {
          peak = Math.max(peak, Math.abs(samples[offset] - 128) / 128);
        }
        const target = Math.min(1, peak * 2.8);
        waveformLevels[index] = waveformLevels[index] * .45 + target * .55;
      }
      drawWaveform(waveformLevels);
      waveFrame = requestAnimationFrame(draw);
    };
    waveFrame = requestAnimationFrame(draw);
  } catch {
    stopLevelMeter(false);
  }
}

function stopMediaTracks() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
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
  if (processing || startingRecording || stoppingRecording || isRecording()) {
    return;
  }
  if (!requireVerifiedAccess() || !confirmReplaceUncopiedResult()) {
    return;
  }
  hideFailure();
  showUploadError("");
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    showFailure("当前浏览器不支持录音，请改用最新版 Safari、Chrome 或 Edge，或直接上传音频。", null, { retry: false, title: "无法录音", stage: false, preserveResult: true });
    return;
  }
  startingRecording = true;
  updateControls();
  try {
    mediaStream = await getMicrophoneStream();
    const candidates = ["audio/webm;codecs=opus", "audio/mp4"];
    const mimeType = candidates.find((type) => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(mediaStream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: 128000,
    });
    const chunks = [];
    let chunkBytes = 0;
    recordingFailed = false;
    recordingStopReason = "";
    recorder.addEventListener("dataavailable", (event) => {
      if (!event.data.size) {
        return;
      }
      chunks.push(event.data);
      chunkBytes += event.data.size;
      if (chunkBytes >= RECORDING_STOP_BYTES && !recordingStopReason) {
        recordingStopReason = "录音已接近 3 MB 上限，已自动结束并整理。";
        stopActiveRecording();
      }
    });
    recorder.addEventListener("error", () => {
      recordingFailed = true;
      stopActiveRecording();
    });
    recorder.addEventListener("stop", async () => {
      const mime = recorder.mimeType || "audio/webm";
      const elapsed = Date.now() - recordingStartedAt;
      const stopReason = recordingStopReason;
      clearInterval(recordingTimer);
      stopMediaTracks();
      stopLevelMeter(true);
      recordingAnnouncement.textContent = `录音结束，已录 ${formatDuration(elapsed)}，开始整理`;
      const audio = new Blob(chunks, { type: mime });
      const audioDetails = {
        blob: audio,
        name: recordingFileName(mime),
        durationMs: elapsed,
        fromRecording: true,
        confirmedReplacement: true,
      };
      recorder = null;
      stoppingRecording = false;
      updateControls();
      if (recordingFailed) {
        showFailure("录音未能完成，可下载已录部分后重新录音。", audioDetails, { retry: false, title: "录音失败", stage: false, preserveResult: true });
        return;
      }
      if (stopReason) {
        showToast(stopReason);
      }
      await processAudio(audio, audioDetails);
    }, { once: true });
    recorder.start(250);
    recordingStartedAt = Date.now();
    recordingTime.textContent = "00:00";
    recordingTime.classList.remove("is-processing");
    recordingAnnouncement.textContent = "开始录音";
    waveformCanvas.setAttribute("aria-label", "实时波形，正在录音 00:00");
    startLevelMeter(mediaStream);
    recordingTimer = setInterval(() => {
      const elapsed = Date.now() - recordingStartedAt;
      const duration = formatDuration(elapsed);
      recordingTime.textContent = duration;
      waveformCanvas.setAttribute("aria-label", `实时波形，正在录音 ${duration}`);
      if (elapsed >= MAX_RECORDING_MS && !recordingStopReason) {
        recordingStopReason = "录音已达到 10 分钟，已自动结束。";
        stopActiveRecording();
      }
    }, 1000);
  } catch (error) {
    stopMediaTracks();
    stopLevelMeter(false);
    recorder = null;
    const denied = error && (error.name === "NotAllowedError" || error.name === "SecurityError");
    const timedOut = error && error.name === "TimeoutError";
    showFailure(denied
      ? "没有获得麦克风权限。请在浏览器地址栏中允许麦克风，或改为上传音频。"
      : timedOut
        ? "麦克风启动超时，请检查权限或改为上传音频。"
        : "无法启动录音，请检查麦克风后重试。", null, { retry: false, title: "无法录音", stage: false, preserveResult: true });
  } finally {
    startingRecording = false;
    updateControls();
  }
}

function showUploadError(message) {
  uploadError.textContent = message;
  uploadError.hidden = !message;
}

function validateUpload(file) {
  if (!file.size) {
    showUploadError("这个音频文件是空的，请重新选择。当前结果已保留。");
    return false;
  }
  const nameParts = String(file.name || "").toLowerCase().split(".");
  const extension = nameParts.length > 1 ? nameParts.pop() : "";
  const mime = resolveMimeType(file);
  if (!UPLOAD_MIME_TYPES.has(mime) || (extension && !UPLOAD_EXTENSIONS.has(extension))) {
    showUploadError("暂不支持这种格式，请选择 mp3、m4a、wav、aac、ogg、flac 或 webm 音频。当前结果已保留。");
    return false;
  }
  if (file.size > MAX_AUDIO_BYTES) {
    showUploadError(`文件实际大小为 ${formatBytes(file.size)}，超过 3 MB 上限，请压缩或剪短后再试。当前结果已保留。`);
    return false;
  }
  return true;
}

function blobToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}

function setProcessingStage(stage) {
  const order = ["transcribing", "correcting"];
  const activeIndex = order.indexOf(stage);
  order.forEach((name, index) => {
    const element = processingSteps[name];
    const complete = stage === "complete" || activeIndex > index;
    const current = activeIndex === index;
    element.classList.toggle("is-complete", complete);
    element.classList.toggle("is-current", current);
    if (current) {
      element.setAttribute("aria-current", "step");
    } else {
      element.removeAttribute("aria-current");
    }
    element.querySelector(".step-state").textContent = complete ? "完成" : current ? "进行中" : "等待";
  });
  if (stage === "transcribing" || stage === "correcting") {
    failureStage = stage === "transcribing" ? "识别语音" : "按名单与整理规则纠错";
    processingStatusText = stage === "transcribing" ? "正在识别语音" : "正在按名单与整理规则纠错";
    if (!filePill.hidden) {
      filePill.textContent = filePill.textContent.replace(/上传中$/, "已上传");
    }
    updateControls();
  }
}

function handleStreamEvent(event) {
  if (!event || typeof event !== "object") {
    return null;
  }
  if (event.type === "stage") {
    setProcessingStage(event.stage);
  }
  if (event.type === "error") {
    throw new Error(event.error || "处理失败，请稍后重试。");
  }
  if (event.type === "result") {
    return event.result || null;
  }
  return null;
}

async function readStreamedResult(response) {
  if (!response.body) {
    throw new Error("浏览器无法读取处理进度，请重试。");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult = null;
  const consumeLine = (line) => {
    if (!line.trim()) {
      return;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error("处理进度数据无法读取，请重试。");
    }
    const result = handleStreamEvent(event);
    if (result) {
      finalResult = result;
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    lines.forEach(consumeLine);
    if (done) {
      break;
    }
  }
  consumeLine(buffer);
  if (!finalResult) {
    throw new Error("处理结果不完整，请重试。");
  }
  return finalResult;
}

function updateResultMeta() {
  if (!currentResult) {
    return;
  }
  const count = outputText.value.length.toLocaleString("zh-CN");
  const mode = storageApi.getSettings(localStore).saveContent ? "保存已开启" : "不保存";
  resultMeta.textContent = `${count} 字 · ${formatProcessingDuration(currentResult.processingMs)} · ${mode} · ${currentResult.changeCount} 处修改`;
}

function autoGrowOutput() {
  outputText.style.height = "auto";
  outputText.style.height = `${Math.max(248, outputText.scrollHeight)}px`;
}

function renderChanges(changes) {
  const lines = String(changes || "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && line !== "无修改");
  const entries = lines.filter((line) => line.includes("→"));
  changesCount.textContent = `${entries.length} 处`;
  changesList.replaceChildren();
  changesList.hidden = true;
  changesToggle.setAttribute("aria-expanded", "false");
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "empty-changes";
    empty.textContent = "本次没有修改。";
    changesList.appendChild(empty);
    return entries.length;
  }
  entries.forEach((line) => {
    const [source, ...rest] = line.replace(/^[-•*]\s*/, "").split("→");
    const targetAndReason = rest.join("→");
    const reasonAt = targetAndReason.search(/\s*\|\s*依据/);
    const target = (reasonAt >= 0 ? targetAndReason.slice(0, reasonAt) : targetAndReason).trim();
    const reason = reasonAt >= 0
      ? targetAndReason.slice(reasonAt).replace(/^\s*\|\s*/, "").trim()
      : "未提供依据";
    const item = document.createElement("div");
    item.className = "change-item";
    const sourceText = document.createElement("span");
    sourceText.textContent = source.trim();
    const arrow = document.createElement("span");
    arrow.className = "change-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "→";
    const targetText = document.createElement("span");
    targetText.textContent = target;
    const reasonText = document.createElement("p");
    reasonText.className = "change-reason";
    reasonText.textContent = reason;
    item.append(sourceText, arrow, targetText, reasonText);
    changesList.appendChild(item);
  });
  return entries.length;
}

async function showResult(result, processingMs) {
  currentResult = {
    id: null,
    original: result.text,
    changes: String(result.changes || "无修改"),
    processingMs,
    needsCopy: false,
    changeCount: 0,
  };
  outputText.value = result.text;
  currentResult.changeCount = renderChanges(currentResult.changes);
  saveMode.textContent = storageApi.getSettings(localStore).saveContent
    ? "复制文字时保存这组修改对"
    : "不保存模式，仅复制文字";
  saveMode.classList.remove("is-pending");
  copyStatus.textContent = "";
  updateResultMeta();
  outputSection.hidden = false;
  autoGrowOutput();
  recordingTime.classList.remove("is-processing");
  recordingAnnouncement.textContent = "整理完成，结果已生成，可以编辑和复制";
  updateControls();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  outputSection.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
  if (!mobileLayout.matches) {
    resultTitle.focus({ preventScroll: true });
  }
}

async function processAudio(audio, details = {}) {
  if (processing || startingRecording || stoppingRecording || isRecording()) {
    showToast("请先结束当前录音，或等待本次整理完成。", true);
    return;
  }
  if (!requireVerifiedAccess()) {
    return;
  }
  const fromRecording = details.fromRecording === true;
  if (!fromRecording && !validateUpload(audio)) {
    return;
  }
  if (!audio.size) {
    showUploadError("没有录到声音，请重试。");
    return;
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    const detailsForDownload = { ...details, blob: audio };
    showFailure(`音频实际大小为 ${formatBytes(audio.size)}，超过 3 MB 上限。`, detailsForDownload, { retry: false, title: "音频超过上限", stage: false, preserveResult: true });
    return;
  }
  if (!details.confirmedReplacement && !confirmReplaceUncopiedResult()) {
    return;
  }
  const names = storageApi.getNames(localStore, sessionStore);
  if (names.length > 20000) {
    showFailure("名单超过 20000 字，请先在设置页缩短。", null, { retry: false, title: "名单过长", stage: false, preserveResult: true });
    return;
  }

  showUploadError("");
  activeAudio = {
    blob: audio,
    name: details.name || audio.name || `voiceflow-audio.${extensionForMime(resolveMimeType(audio))}`,
    durationMs: details.durationMs || 0,
    fromRecording,
  };
  clearResult();
  hideFailure();
  processing = true;
  processingStatusText = fromRecording ? "录音已结束，正在上传并整理" : "正在上传音频";
  failureStage = "上传音频";
  cancelRequested = false;
  requestTimedOut = false;
  processingPanel.hidden = false;
  setProcessingStage("uploading");
  recordingTime.textContent = activeAudio.durationMs ? formatDuration(activeAudio.durationMs) : "--:--";
  recordingTime.classList.add("is-processing");
  waveformCanvas.setAttribute("aria-label", "无实时波形，正在上传和处理音频");
  if (!fromRecording) {
    stopLevelMeter(false);
    filePill.textContent = `${activeAudio.name} · ${formatBytes(audio.size)} · 上传中`;
    filePill.hidden = false;
  } else {
    filePill.hidden = true;
  }
  const processingStartedAt = performance.now();
  updateControls();
  const controller = new AbortController();
  activeController = controller;
  const timeout = setTimeout(() => {
    requestTimedOut = true;
    controller.abort();
  }, 65000);

  try {
    const encodedAudio = blobToBase64(await audio.arrayBuffer());
    const response = await fetch("/api/transcribe?stream=1", {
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
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      if (response.status === 401) {
        markAccessUnverified("访问口令不正确，请重新验证。");
        failureStage = "验证访问口令";
      }
      throw new Error(failure.error || "处理失败，请稍后重试。");
    }
    const contentType = response.headers.get("Content-Type") || "";
    const result = contentType.includes("application/x-ndjson")
      ? await readStreamedResult(response)
      : await response.json();
    if (!result || typeof result.text !== "string" || !result.text.trim()) {
      throw new Error("整理结果为空，请重试。");
    }
    if (cancelRequested || requestTimedOut) {
      throw new DOMException("处理已中止", "AbortError");
    }
    setProcessingStage("complete");
    const processingMs = performance.now() - processingStartedAt;
    processingPanel.hidden = true;
    await showResult(result, processingMs);
  } catch (error) {
    if (cancelRequested) {
      showToast("已取消，本次内容未保存。");
      recordingTime.classList.remove("is-processing");
    } else {
      const message = requestTimedOut || (error && error.name === "AbortError")
        ? "处理超时，请换一段较短的录音再试。"
        : readableError(error);
      showFailure(message, activeAudio);
    }
  } finally {
    clearTimeout(timeout);
    processing = false;
    activeController = null;
    processingPanel.hidden = true;
    filePill.hidden = true;
    recordingTime.classList.remove("is-processing");
    updateControls();
    if (!accessVerified) {
      accessKeyInput.focus();
      accessKeyInput.select();
    }
  }
}

function selectAllOutput() {
  outputText.focus();
  outputText.select();
}

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const selectionStart = outputText.selectionStart;
  const selectionEnd = outputText.selectionEnd;
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.readOnly = true;
  helper.style.position = "fixed";
  helper.style.left = "-10000px";
  helper.style.top = "0";
  document.body.appendChild(helper);
  helper.focus();
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  helper.remove();
  if (previousFocus && typeof previousFocus.focus === "function") {
    previousFocus.focus({ preventScroll: true });
  }
  if (previousFocus === outputText) {
    outputText.setSelectionRange(selectionStart, selectionEnd);
  }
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
      selectAllOutput();
      throw new Error("浏览器未允许复制，已选中全文，请手动复制。");
    }
  }
  if (!legacyCopy(text)) {
    selectAllOutput();
    throw new Error("浏览器未允许复制，已选中全文，请手动复制。");
  }
}

recordButton.addEventListener("click", () => {
  if (isRecording()) {
    stopActiveRecording();
  } else if (!processing && !startingRecording && !stoppingRecording) {
    startRecording();
  }
});

fileInput.addEventListener("change", () => {
  const [file] = fileInput.files;
  fileInput.value = "";
  if (file) {
    processAudio(file, { name: file.name });
  }
});

function hasDraggedFiles(event) {
  return Boolean(event.dataTransfer && [...event.dataTransfer.types].includes("Files"));
}

function canAcceptDrag(event) {
  return accessVerified && !processing && !startingRecording && !stoppingRecording && !isRecording()
    && hasDraggedFiles(event);
}

function resetDragState() {
  dragDepth = 0;
  dragOverlay.hidden = true;
}

window.addEventListener("dragenter", (event) => {
  if (!hasDraggedFiles(event)) {
    return;
  }
  event.preventDefault();
  if (!canAcceptDrag(event)) {
    event.dataTransfer.dropEffect = "none";
    return;
  }
  dragDepth += 1;
  dragOverlay.hidden = false;
});

window.addEventListener("dragover", (event) => {
  if (!hasDraggedFiles(event)) {
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = canAcceptDrag(event) ? "copy" : "none";
});

window.addEventListener("dragleave", (event) => {
  if (!dragDepth) {
    return;
  }
  event.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) {
    resetDragState();
  }
});

window.addEventListener("dragend", resetDragState);

window.addEventListener("drop", (event) => {
  if (!hasDraggedFiles(event)) {
    return;
  }
  event.preventDefault();
  resetDragState();
  if (!canAcceptDrag(event)) {
    showUploadError(accessVerified ? "请等待当前录音或整理完成后再拖放音频。当前结果已保留。" : "请先验证访问口令再拖放音频。当前结果已保留。");
    return;
  }
  const [file] = event.dataTransfer.files;
  if (file) {
    processAudio(file, { name: file.name });
  }
});

cancelButton.addEventListener("click", () => {
  if (!processing || !activeController) {
    return;
  }
  cancelRequested = true;
  cancelButton.disabled = true;
  activeController.abort();
});

retryButton.addEventListener("click", () => {
  if (!activeAudio || processing || !accessVerified) {
    return;
  }
  processAudio(activeAudio.blob, activeAudio);
});

outputText.addEventListener("input", () => {
  autoGrowOutput();
  if (!currentResult) {
    return;
  }
  currentResult.needsCopy = true;
  saveMode.textContent = "已修改，尚未复制";
  saveMode.classList.add("is-pending");
  copyStatus.textContent = "";
  updateResultMeta();
});

changesToggle.addEventListener("click", () => {
  const expanded = changesToggle.getAttribute("aria-expanded") === "true";
  changesToggle.setAttribute("aria-expanded", String(!expanded));
  changesList.hidden = expanded;
});

copyButton.addEventListener("click", async () => {
  const snapshot = currentResult;
  if (!snapshot || processing || copying) {
    return;
  }
  const copiedText = outputText.value;
  copying = true;
  copyButton.textContent = "复制中…";
  updateControls();
  try {
    await copyText(copiedText);
  } catch (error) {
    const message = error.message || "复制失败，已选中全文，请手动复制。";
    if (currentResult === snapshot) {
      copyStatus.textContent = message;
    }
    copying = false;
    copyButton.textContent = "复制文字";
    updateControls();
    showToast(message, true);
    return;
  }

  if (currentResult !== snapshot) {
    copying = false;
    copyButton.textContent = "复制文字";
    updateControls();
    showToast("已复制原结果；当前结果已更换，本次未保存修改对。", true);
    return;
  }

  let feedback = "已复制；本次未保存";
  let storageFailed = false;
  if (storageApi.getSettings(localStore).saveContent) {
    try {
      const saved = storageApi.upsertPair(localStore, {
        id: snapshot.id,
        original: snapshot.original,
        edited: copiedText,
        changes: snapshot.changes,
      });
      if (saved.saved && saved.pair) {
        snapshot.id = saved.pair.id;
        feedback = saved.persistent ? "已复制；已保存修改对" : "已复制；修改对仅在本页暂存";
      } else {
        feedback = "已复制；本次未保存";
      }
    } catch {
      feedback = "已复制；修改对未能保存";
      storageFailed = true;
    }
  }
  const hasNewerEdits = outputText.value !== copiedText;
  snapshot.needsCopy = hasNewerEdits;
  saveMode.textContent = hasNewerEdits
    ? "已复制点击时内容；后续修改尚未复制"
    : storageApi.getSettings(localStore).saveContent
      ? "再次复制会更新同一组修改对"
      : "不保存模式，仅复制文字";
  saveMode.classList.toggle("is-pending", hasNewerEdits);
  copyStatus.textContent = feedback;
  updateResultMeta();
  clearTimeout(copyTimer);
  copying = false;
  copyButton.textContent = "已复制";
  updateControls();
  showToast(feedback, storageFailed);
  copyTimer = setTimeout(() => {
    copyButton.textContent = "复制文字";
  }, 2000);
});

document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  const target = event.target;
  if (target instanceof Element && target.closest("input, textarea, button, dialog, [contenteditable='true']")) {
    return;
  }
  if (!accessVerified || processing || startingRecording || stoppingRecording) {
    return;
  }
  event.preventDefault();
  if (isRecording()) {
    stopActiveRecording();
  } else {
    startRecording();
  }
});

window.addEventListener("resize", () => {
  resizeWaveform();
  if (currentResult) {
    autoGrowOutput();
  }
});
window.addEventListener("beforeunload", (event) => {
  if (isRecording() || stoppingRecording || (currentResult && currentResult.needsCopy)) {
    event.preventDefault();
    event.returnValue = "";
  }
});
window.addEventListener("pagehide", () => {
  stopMediaTracks();
  stopLevelMeter(false);
  if (activeController) {
    activeController.abort();
  }
  if (downloadAudioUrl) {
    URL.revokeObjectURL(downloadAudioUrl);
  }
});

resizeWaveform();
updateControls();
