const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const TARGET_SAMPLE_RATE = 16000;
const DEFAULT_SHORTCUT = "CommandOrControl+Shift+Space";

const modelStatusEl = document.getElementById("model-status");
const modelStatusTextEl = document.getElementById("model-status-text");
const modelSelectEl = document.getElementById("model-select");
const realtimeToggleEl = document.getElementById("realtime-toggle");

const shortcutCardEl = document.getElementById("shortcut-card");
const shortcutRecorderBtn = document.getElementById("shortcut-recorder-btn");
const shortcutKeysEl = document.getElementById("shortcut-keys");
const shortcutActionLabelEl = document.getElementById("shortcut-action-label");
const shortcutResetBtn = document.getElementById("shortcut-reset-btn");
const presetChips = Array.from(document.querySelectorAll(".preset-chip"));

const recordZoneEl = document.getElementById("record-zone");
const recordBtn = document.getElementById("record-btn");
const stopBtn = document.getElementById("stop-btn");
const liveWaveEl = document.getElementById("live-wave");
const liveWaveBars = Array.from(liveWaveEl.querySelectorAll("span"));
const recordTitleEl = document.getElementById("record-title");
const recordHintEl = document.getElementById("record-hint");
const recordTimerEl = document.getElementById("record-timer");
const dropZoneEl = document.getElementById("drop-zone");
const audioFileInput = document.getElementById("audio-file");
const fileNameEl = document.getElementById("file-name");
const fileMetaEl = document.getElementById("file-meta");
const transcribeBtn = document.getElementById("transcribe-btn");
const transcribeLabelEl = document.getElementById("transcribe-label");
const feedbackEl = document.getElementById("feedback");
const transcriptBox = document.getElementById("transcript-box");
const transcriptStateEl = document.getElementById("transcript-state");
const charCountEl = document.getElementById("char-count");
const clearBtn = document.getElementById("clear-btn");
const saveEditBtn = document.getElementById("save-edit-btn");
const copyBtn = document.getElementById("copy-btn");
const downloadBtn = document.getElementById("download-btn");
const historySearchInput = document.getElementById("history-search");
const clearHistoryBtn = document.getElementById("clear-history-btn");
const historyListEl = document.getElementById("history-list");
const toastEl = document.getElementById("toast");

let selectedAudio = null;
let activeHistoryId = null;
let pendingGlobalPaste = false;
let currentShortcut = DEFAULT_SHORTCUT;
let capturingShortcut = false;
let modelReady = false;
let busy = false;
let recording = false;
let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let timerInterval = null;
let overlayTickInterval = null;
let overlayHideTimeout = null;
let recordingStart = 0;
let liveAudioCtx = null;
let liveProcessor = null;
let liveGain = null;
let liveAnalyser = null;
let liveTimerInterval = null;
let liveInFlight = false;
let pcmChunks = [];
let latestLiveText = "";
let toastTimeout = null;

function showToast(message, isError = false) {
  if (!message) return;
  clearTimeout(toastTimeout);
  toastEl.textContent = message;
  toastEl.classList.toggle("is-error", isError);
  toastEl.classList.remove("hidden");
  toastTimeout = window.setTimeout(() => {
    toastEl.classList.add("hidden");
  }, 2600);
}

function setFeedback(text, isError = false) {
  if (!text) {
    feedbackEl.classList.add("hidden");
    feedbackEl.textContent = "";
    return;
  }
  feedbackEl.textContent = text;
  feedbackEl.classList.toggle("is-error", isError);
  feedbackEl.classList.remove("hidden");
}

function playTone(frequency = 660, durationMs = 80) {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
    osc.onended = () => void ctx.close();
  } catch {
    // Ignore audio feedback errors.
  }
}

/* ---------- Custom Shortcut Helpers ---------- */

function renderShortcut(accelerator) {
  currentShortcut = accelerator || DEFAULT_SHORTCUT;
  const parts = currentShortcut
    .replace(/CommandOrControl/g, "Ctrl")
    .split("+")
    .filter(Boolean);

  shortcutKeysEl.innerHTML = "";
  for (const part of parts) {
    const kbd = document.createElement("kbd");
    kbd.textContent = part;
    shortcutKeysEl.appendChild(kbd);
  }

  presetChips.forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.shortcut === currentShortcut);
  });
}

function keyEventToAccelerator(event) {
  const modifiers = [];
  if (event.ctrlKey || event.metaKey) modifiers.push("CommandOrControl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");

  const code = event.code || "";
  const key = event.key || "";

  if (["Control", "Shift", "Alt", "Meta"].includes(key)) {
    return null;
  }

  let mainKey = "";
  if (code === "Space" || key === " ") {
    mainKey = "Space";
  } else if (/^F([1-9]|1[0-2])$/.test(key)) {
    mainKey = key;
  } else if (/^Key([A-Z])$/.test(code)) {
    mainKey = code.slice(3);
  } else if (/^Digit([0-9])$/.test(code)) {
    mainKey = code.slice(5);
  } else if (["Tab", "Enter", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown"].includes(key)) {
    mainKey = key;
  } else if (key.startsWith("Arrow")) {
    mainKey = key.replace("Arrow", "");
  } else if (key.length === 1 && /^[a-zA-Z0-9]$/.test(key)) {
    mainKey = key.toUpperCase();
  } else {
    return null;
  }

  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(mainKey);
  if (!isFunctionKey && modifiers.length === 0) {
    return null;
  }

  return [...modifiers, mainKey].join("+");
}

async function applyShortcut(accelerator) {
  const res = await window.rajApp.setShortcut(accelerator);
  renderShortcut(res.shortcut);
  if (res.ok) {
    showToast(`Shortcut ကို ${res.shortcut.replace(/CommandOrControl/g, "Ctrl")} သို့ သိမ်းပြီးပါပြီ`);
  } else {
    showToast("ရွေးထားသော Shortcut ကို တခြား App က သုံးနေပါတယ်", true);
  }
}

async function enterShortcutCapture() {
  if (capturingShortcut) {
    await exitShortcutCapture(true);
    return;
  }
  capturingShortcut = true;
  await window.rajApp.pauseShortcut();
  shortcutCardEl.classList.add("is-capturing");
  shortcutKeysEl.innerHTML = "<kbd>Press keys…</kbd>";
  shortcutActionLabelEl.textContent = "Esc to cancel";
}

async function exitShortcutCapture(restoreCurrent = false) {
  if (!capturingShortcut) return;
  capturingShortcut = false;
  shortcutCardEl.classList.remove("is-capturing");
  shortcutActionLabelEl.textContent = "Customize";
  if (restoreCurrent) {
    const res = await window.rajApp.setShortcut(currentShortcut);
    renderShortcut(res.shortcut);
  }
}

shortcutRecorderBtn.addEventListener("click", () => {
  void enterShortcutCapture();
});

shortcutResetBtn.addEventListener("click", () => {
  void exitShortcutCapture(false);
  void applyShortcut(DEFAULT_SHORTCUT);
});

presetChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    void exitShortcutCapture(false);
    void applyShortcut(chip.dataset.shortcut);
  });
});

window.addEventListener("keydown", (event) => {
  if (!capturingShortcut) return;
  event.preventDefault();
  event.stopPropagation();

  if (event.key === "Escape") {
    void exitShortcutCapture(true);
    return;
  }

  const acc = keyEventToAccelerator(event);
  if (!acc) return;

  void exitShortcutCapture(false);
  void applyShortcut(acc);
});

/* ---------- Overlay Popup Helpers ---------- */

function pushOverlay(state) {
  clearTimeout(overlayHideTimeout);
  void window.rajApp.updateOverlay(state);
}

function hideOverlaySoon(delayMs = 1500) {
  clearTimeout(overlayHideTimeout);
  overlayHideTimeout = window.setTimeout(() => {
    void window.rajApp.updateOverlay({ visible: false });
  }, delayMs);
}

function readMicLevel() {
  if (!liveAnalyser) return 0.14;
  const data = new Uint8Array(liveAnalyser.fftSize);
  liveAnalyser.getByteTimeDomainData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) {
    const norm = (data[i] - 128) / 128;
    sum += norm * norm;
  }
  const rms = Math.sqrt(sum / data.length);
  return Math.min(1, Math.max(0.08, rms * 4.5));
}

function updateInAppWave(level) {
  const weights = [0.45, 0.78, 1, 0.92, 1, 0.75, 0.45];
  liveWaveBars.forEach((bar, idx) => {
    const jitter = 0.8 + Math.random() * 0.4;
    const h = Math.max(8, Math.min(48, Math.round(10 + level * 38 * weights[idx] * jitter)));
    bar.style.height = `${h}px`;
  });
}

/* ---------- Core UI & History ---------- */

function updateControls() {
  transcribeBtn.disabled = !selectedAudio || !modelReady || busy || recording;
  const hasText = Boolean(transcriptBox.value.trim());
  clearBtn.disabled = !hasText;
  copyBtn.disabled = !hasText;
  downloadBtn.disabled = !hasText;
  saveEditBtn.classList.toggle("hidden", activeHistoryId === null);
  charCountEl.textContent = `${transcriptBox.value.length.toLocaleString()} characters`;
}

async function refreshHistory() {
  const entries = await window.rajApp.historyList({
    limit: 50,
    search: historySearchInput.value,
  });
  clearHistoryBtn.disabled = entries.length === 0;
  historyListEl.innerHTML = "";

  if (entries.length === 0) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = historySearchInput.value.trim()
      ? "ရှာဖွေမှုနှင့် ကိုက်ညီသော မှတ်တမ်းမတွေ့ပါ။"
      : "မှတ်တမ်းမရှိသေးပါ။ စာသားပြောင်းပြီးပါက SQLite ထဲမှာ အလိုအလျောက် သိမ်းပေးပါမယ်။";
    historyListEl.appendChild(empty);
    return;
  }

  for (const item of entries) {
    const row = document.createElement("div");
    row.className = `history-item${item.id === activeHistoryId ? " is-active" : ""}`;

    const body = document.createElement("div");
    body.className = "history-item-body";

    const meta = document.createElement("div");
    meta.className = "history-item-meta";
    const modelNames = {
      myanmar_asr: "myanmar_asr",
      raj_0_6b: "Raj-0.6B",
      whisper_small: "Whisper Small",
      whisper_medium: "Whisper Medium",
      whisper_large_v3_turbo: "Whisper Turbo",
    };
    const modelLabel = modelNames[item.model_name] || item.model_name || "myanmar_asr";

    const modelPill = document.createElement("span");
    modelPill.className = "meta-pill";
    modelPill.textContent = modelLabel;

    const metaText = document.createElement("span");
    metaText.textContent = `${item.source_name} · ${item.duration_sec}s · ${item.created_at}`;
    meta.append(modelPill, metaText);

    const preview = document.createElement("p");
    preview.className = "history-item-text";
    preview.textContent = item.transcript;

    body.append(meta, preview);
    body.addEventListener("click", () => {
      activeHistoryId = item.id;
      transcriptBox.value = item.transcript;
      transcriptStateEl.textContent = `HISTORY #${item.id} · ${item.duration_sec}s`;
      setFeedback("မှတ်တမ်းကို ဖွင့်ထားပါတယ်။ ပြင်ဆင်ပြီး Save Edit နှိပ်နိုင်ပါတယ်။");
      updateControls();
      refreshHistory();
    });

    const actions = document.createElement("div");
    actions.className = "history-item-actions";

    const copyItemBtn = document.createElement("button");
    copyItemBtn.className = "history-action-btn";
    copyItemBtn.type = "button";
    copyItemBtn.textContent = "Copy";
    copyItemBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(item.transcript);
        showToast("မှတ်တမ်းစာသားကို Copy ကူးပြီးပါပြီ");
      } catch {
        showToast("Copy ကူးမရပါ", true);
      }
    });

    const delBtn = document.createElement("button");
    delBtn.className = "history-action-btn is-danger";
    delBtn.type = "button";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      await window.rajApp.historyDelete(item.id);
      if (activeHistoryId === item.id) activeHistoryId = null;
      updateControls();
      await refreshHistory();
    });

    actions.append(copyItemBtn, delBtn);
    row.append(body, actions);
    historyListEl.appendChild(row);
  }
}

function applyStatus(state) {
  modelReady = Boolean(state?.ready);
  if (state?.model && modelSelectEl.value !== state.model) {
    modelSelectEl.value = state.model;
  }
  modelStatusEl.classList.remove("is-loading", "is-ready", "is-error");
  if (state?.status === "ready") {
    modelStatusEl.classList.add("is-ready");
  } else if (state?.status === "error") {
    modelStatusEl.classList.add("is-error");
    setFeedback(state.message || "Model ဖွင့်မရပါ။", true);
  } else {
    modelStatusEl.classList.add("is-loading");
  }
  modelStatusTextEl.textContent = state?.message || "Model ကို ပြင်ဆင်နေပါတယ်…";
  updateControls();
}

function formatDuration(ms) {
  const sec = Math.floor(ms / 1000);
  const mins = String(Math.floor(sec / 60)).padStart(2, "0");
  const secs = String(sec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function encodeWav16kMono(float32Samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + float32Samples.length * 2);
  const view = new DataView(buffer);

  function writeString(offset, str) {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeString(0, "RIFF");
  view.setUint32(4, 36 + float32Samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, float32Samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < float32Samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

async function convertTo16kWavBuffer(blobOrFile) {
  const arrayBuffer = await blobOrFile.arrayBuffer();
  const audioCtx = new AudioContext();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);
  await audioCtx.close();

  const durationSec = Number(decoded.duration.toFixed(2));
  const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  const wavBlob = encodeWav16kMono(rendered.getChannelData(0), TARGET_SAMPLE_RATE);
  return { wavBuffer: await wavBlob.arrayBuffer(), durationSec };
}

function selectAudioFile(file, label) {
  if (!file) return;
  if (file.size > MAX_AUDIO_BYTES) {
    selectedAudio = null;
    setFeedback("အသံဖိုင်အရွယ်အစား 25 MB ထက်မကျော်ရပါ။", true);
    updateControls();
    return;
  }
  selectedAudio = { file, label };
  fileNameEl.textContent = file.name;
  fileMetaEl.textContent = `${label} · ${(file.size / (1024 * 1024)).toFixed(2)} MB`;
  setFeedback("");
  updateControls();
}

function mergePcmChunks(chunks, maxSamples) {
  let total = chunks.reduce((acc, c) => acc + c.length, 0);
  if (total === 0) return new Float32Array(0);
  const startOffset = maxSamples && total > maxSamples ? total - maxSamples : 0;
  const out = new Float32Array(total - startOffset);
  let skipped = 0;
  let writePos = 0;
  for (const chunk of chunks) {
    if (skipped + chunk.length <= startOffset) {
      skipped += chunk.length;
      continue;
    }
    const localStart = Math.max(0, startOffset - skipped);
    const slice = localStart > 0 ? chunk.subarray(localStart) : chunk;
    out.set(slice, writePos);
    writePos += slice.length;
    skipped += chunk.length;
  }
  return out;
}

function stopLiveCapture() {
  if (liveTimerInterval) {
    clearInterval(liveTimerInterval);
    liveTimerInterval = null;
  }
  if (overlayTickInterval) {
    clearInterval(overlayTickInterval);
    overlayTickInterval = null;
  }
  if (liveProcessor) {
    liveProcessor.disconnect();
    liveProcessor.onaudioprocess = null;
    liveProcessor = null;
  }
  if (liveGain) {
    liveGain.disconnect();
    liveGain = null;
  }
  liveAnalyser = null;
  if (liveAudioCtx) {
    void liveAudioCtx.close();
    liveAudioCtx = null;
  }
  pcmChunks = [];
}

async function runLiveTranscribePass() {
  if (!recording || !realtimeToggleEl.checked || !modelReady || liveInFlight) return;
  const samples = mergePcmChunks(pcmChunks, TARGET_SAMPLE_RATE * 30);
  if (samples.length < TARGET_SAMPLE_RATE * 0.6) return;

  liveInFlight = true;
  try {
    const wavBlob = encodeWav16kMono(samples, TARGET_SAMPLE_RATE);
    const wavBuffer = await wavBlob.arrayBuffer();
    const data = await window.rajApp.transcribe({
      wavBuffer,
      sourceName: "live-mic",
      sourceType: "mic",
      durationSec: Number((samples.length / TARGET_SAMPLE_RATE).toFixed(2)),
      saveHistory: false,
    });
    if (recording && data.text) {
      latestLiveText = data.text;
      transcriptBox.value = data.text;
      transcriptStateEl.textContent = "LIVE TRANSCRIBING…";
      updateControls();
    }
  } catch {
    // Ignore transient live pass errors; final pass will run on stop.
  } finally {
    liveInFlight = false;
  }
}

async function startRecording() {
  if (recording || busy) return;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) =>
      MediaRecorder.isTypeSupported(t)
    );
    mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
    audioChunks = [];
    pcmChunks = [];
    latestLiveText = "";

    liveAudioCtx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    const source = liveAudioCtx.createMediaStreamSource(mediaStream);
    liveAnalyser = liveAudioCtx.createAnalyser();
    liveAnalyser.fftSize = 256;
    source.connect(liveAnalyser);

    if (realtimeToggleEl.checked) {
      liveProcessor = liveAudioCtx.createScriptProcessor(4096, 1, 1);
      liveGain = liveAudioCtx.createGain();
      liveGain.gain.value = 0;
      liveProcessor.onaudioprocess = (event) => {
        if (!recording) return;
        const input = event.inputBuffer.getChannelData(0);
        pcmChunks.push(new Float32Array(input));
      };
      source.connect(liveProcessor);
      liveProcessor.connect(liveGain);
      liveGain.connect(liveAudioCtx.destination);
      liveTimerInterval = window.setInterval(() => {
        void runLiveTranscribePass();
      }, 1800);
    }

    mediaRecorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) audioChunks.push(event.data);
    });

    mediaRecorder.addEventListener(
      "stop",
      () => {
        clearInterval(timerInterval);
        stopLiveCapture();
        mediaStream?.getTracks().forEach((t) => t.stop());
        mediaStream = null;
        recording = false;
        recordZoneEl.classList.remove("is-recording");
        recordBtn.classList.remove("hidden");
        liveWaveEl.classList.add("hidden");
        stopBtn.classList.add("hidden");
        recordTimerEl.classList.add("hidden");
        recordTitleEl.textContent = "အသံသွင်းရန် နှိပ်ပါ";
        recordHintEl.textContent = "မြန်မာဘာသာဖြင့် ပြောပြီး ပြီးလျှင် ရပ်ပါ";

        const rawBlob = new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" });
        const recordedFile = new File([rawBlob], "microphone-recording.webm", { type: rawBlob.type });
        selectAudioFile(recordedFile, "Microphone recording");
        if (modelReady) {
          void handleTranscribe();
        } else {
          pushOverlay({ visible: false });
          setFeedback("အသံသွင်းပြီးပါပြီ။ Model အဆင်သင့်ဖြစ်တာနဲ့ စာသားပြောင်းရန် နှိပ်ပါ။");
        }
      },
      { once: true }
    );

    mediaRecorder.start();
    recording = true;
    recordingStart = Date.now();
    recordTimerEl.textContent = "00:00";

    timerInterval = window.setInterval(() => {
      recordTimerEl.textContent = formatDuration(Date.now() - recordingStart);
    }, 250);

    pushOverlay({
      visible: true,
      phase: "recording",
      timer: "00:00",
      text: "",
      level: 0.15,
    });

    overlayTickInterval = window.setInterval(() => {
      if (!recording) return;
      const level = readMicLevel();
      updateInAppWave(level);
      pushOverlay({
        visible: true,
        phase: "recording",
        timer: formatDuration(Date.now() - recordingStart),
        text: latestLiveText,
        level,
      });
    }, 110);

    recordZoneEl.classList.add("is-recording");
    recordBtn.classList.add("hidden");
    liveWaveEl.classList.remove("hidden");
    stopBtn.classList.remove("hidden");
    recordTimerEl.classList.remove("hidden");
    recordTitleEl.textContent = "အသံသွင်းနေပါတယ်";
    recordHintEl.textContent = "ပြောပြီးလျှင် ရပ်တန့်ရန် နှိပ်ပါ";
    setFeedback("");
    updateControls();
  } catch {
    pushOverlay({ visible: false });
    setFeedback("မိုက်ခရိုဖုန်း အသုံးပြုခွင့်မရပါ။ Permission စစ်ဆေးပါ။", true);
  }
}

function stopRecording() {
  if (mediaRecorder?.state === "recording") {
    mediaRecorder.stop();
  }
}

async function handleTranscribe() {
  if (!selectedAudio || !modelReady || busy) return;
  busy = true;
  transcribeLabelEl.textContent = "စာသားပြောင်းနေပါတယ်…";
  transcriptStateEl.textContent = "TRANSCRIBING…";
  setFeedback("အသံကို စာသားပြောင်းနေပါတယ်…");
  updateControls();

  const fromMic = selectedAudio.label === "Microphone recording";
  if (fromMic || pendingGlobalPaste) {
    pushOverlay({
      visible: true,
      phase: "transcribing",
      text: latestLiveText || "ခဏစောင့်ပေးပါ…",
    });
  }

  try {
    const { wavBuffer, durationSec } = await convertTo16kWavBuffer(selectedAudio.file);
    const data = await window.rajApp.transcribe({
      wavBuffer,
      sourceName: selectedAudio.file.name,
      sourceType: fromMic ? "mic" : "file",
      durationSec,
    });

    activeHistoryId = data.entry?.id ?? null;
    transcriptBox.value = data.text || "";
    if (data.text) {
      if (pendingGlobalPaste) {
        pendingGlobalPaste = false;
        await window.rajApp.pasteText(data.text);
        playTone(880, 90);
        transcriptStateEl.textContent = `PASTED · ${durationSec}s · SAVED TO SQLITE`;
        setFeedback("ပြီးပါပြီ။ Cursor ချထားသော Input Box ထဲသို့ စာသားထည့်ပြီး SQLite ထဲ သိမ်းပြီးပါပြီ။");
        pushOverlay({
          visible: true,
          phase: "done",
          text: data.text,
        });
        hideOverlaySoon(1400);
      } else {
        transcriptStateEl.textContent = `COMPLETE · ${durationSec}s · SAVED TO SQLITE`;
        setFeedback("ပြီးပါပြီ။ SQLite မှတ်တမ်းထဲ သိမ်းပြီးပါပြီ။");
        if (fromMic) {
          pushOverlay({
            visible: true,
            phase: "done",
            text: data.text,
          });
          hideOverlaySoon(1400);
        }
      }
      await refreshHistory();
    } else {
      if (pendingGlobalPaste) {
        pendingGlobalPaste = false;
        playTone(330, 120);
      }
      transcriptStateEl.textContent = "NO SPEECH DETECTED";
      setFeedback("စကားသံမတွေ့ပါ။ အသံပိုရှင်းတဲ့ဖိုင်နဲ့ ထပ်စမ်းပါ။", true);
      if (fromMic) {
        pushOverlay({
          visible: true,
          phase: "error",
          text: "စကားသံမတွေ့ပါ။ ထပ်မံပြောကြည့်ပါ",
        });
        hideOverlaySoon(1800);
      }
    }
  } catch (err) {
    pendingGlobalPaste = false;
    transcriptStateEl.textContent = "ERROR";
    setFeedback(err.message || "စာသားပြောင်းခြင်း မအောင်မြင်ပါ။", true);
    if (fromMic) {
      pushOverlay({
        visible: true,
        phase: "error",
        text: err.message || "စာသားပြောင်းခြင်း မအောင်မြင်ပါ",
      });
      hideOverlaySoon(2000);
    }
  } finally {
    busy = false;
    transcribeLabelEl.textContent = "စာသားပြောင်းရန်";
    updateControls();
  }
}

modelSelectEl.addEventListener("change", async (event) => {
  setFeedback("");
  await window.rajApp.switchModel(event.target.value);
});

window.rajApp.onDictationToggle(() => {
  if (!modelReady || busy) {
    playTone(300, 120);
    return;
  }
  if (!recording) {
    pendingGlobalPaste = true;
    playTone(660, 80);
    void startRecording();
  } else {
    playTone(520, 80);
    stopRecording();
  }
});

recordBtn.addEventListener("click", startRecording);
stopBtn.addEventListener("click", stopRecording);
transcribeBtn.addEventListener("click", handleTranscribe);

audioFileInput.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  if (file) selectAudioFile(file, "Audio file");
});

dropZoneEl.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropZoneEl.classList.add("is-dragover");
});

dropZoneEl.addEventListener("dragleave", () => {
  dropZoneEl.classList.remove("is-dragover");
});

dropZoneEl.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZoneEl.classList.remove("is-dragover");
  const file = event.dataTransfer?.files?.[0];
  if (file) selectAudioFile(file, "Dropped file");
});

transcriptBox.addEventListener("input", updateControls);

clearBtn.addEventListener("click", () => {
  activeHistoryId = null;
  transcriptBox.value = "";
  transcriptStateEl.textContent = "READY";
  setFeedback("");
  updateControls();
  refreshHistory();
});

saveEditBtn.addEventListener("click", async () => {
  if (activeHistoryId === null) return;
  await window.rajApp.historyUpdate(activeHistoryId, transcriptBox.value);
  showToast("ပြင်ဆင်ထားသော စာသားကို သိမ်းပြီးပါပြီ");
  await refreshHistory();
});

historySearchInput.addEventListener("input", () => {
  refreshHistory();
});

clearHistoryBtn.addEventListener("click", async () => {
  await window.rajApp.historyClear();
  activeHistoryId = null;
  updateControls();
  await refreshHistory();
  showToast("မှတ်တမ်းအားလုံးကို ဖျက်ပြီးပါပြီ");
});

copyBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(transcriptBox.value);
    showToast("စာသားကို Copy ကူးပြီးပါပြီ");
  } catch {
    showToast("Copy ကူးမရပါ", true);
  }
});

downloadBtn.addEventListener("click", () => {
  const blob = new Blob([transcriptBox.value], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "echotype-transcript.txt";
  link.click();
  URL.revokeObjectURL(url);
});

window.rajApp.onStatus(applyStatus);
window.rajApp.getStatus().then(applyStatus);
window.rajApp.getShortcut().then(({ shortcut }) => renderShortcut(shortcut));
updateControls();
refreshHistory();
