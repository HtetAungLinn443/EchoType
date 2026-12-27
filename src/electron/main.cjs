const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");
const { spawn, spawnSync, execFile } = require("node:child_process");
const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  clipboard,
  screen,
  shell,
  Tray,
  Menu,
  nativeImage,
  dialog,
} = require("electron");
const { HistoryDatabase } = require("./db.cjs");
const { parseCommand } = require("./commands.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_CWD = app.isPackaged ? process.resourcesPath : PROJECT_ROOT;
const DATA_ROOT = app.isPackaged ? app.getPath("userData") : PROJECT_ROOT;
const MODELS_ROOT = path.join(DATA_ROOT, "models");
const RUNTIME_DIR = path.join(DATA_ROOT, "runtime", "llama-cpp");
const RAJ_MODEL_DIR = path.join(MODELS_ROOT, "raj-0.6b");
const MYANMAR_MODEL_DIR = path.join(MODELS_ROOT, "myanmar_asr");
const WHISPER_MODEL_DIR = path.join(MODELS_ROOT, "whisper");
const NLLB_MODEL_DIR = path.join(MODELS_ROOT, "nllb");
const DB_PATH = app.isPackaged
  ? path.join(app.getPath("userData"), "history.sqlite")
  : path.join(PROJECT_ROOT, "data", "history.sqlite");

const LLAMA_ZIP_URL =
  "https://github.com/ggml-org/llama.cpp/releases/download/b13141/llama-b13141-bin-win-cpu-x64.zip";
const RAJ_GGUF_BASE = "https://huggingface.co/aungzaythant/Raj-0.6B/resolve/main/gguf";
const SERVER_HOST = "127.0.0.1";
const SERVER_PORT = 8081;
const SERVER_URL = `http://${SERVER_HOST}:${SERVER_PORT}`;
const TRANSLATE_PORT = 8082;
const TRANSLATE_URL = `http://${SERVER_HOST}:${TRANSLATE_PORT}`;
const DEFAULT_SHORTCUT = "CommandOrControl+Shift+Space";
const DAY_MS = 24 * 60 * 60 * 1000;
const AUDIO_EXTENSIONS = new Set([".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm"]);
const SETTING_KEYS = ["ui_language", "commands_enabled", "retention_days", "folder_watch_path", "profiles"];
const WHISPER_REPO_DIRS = {
  whisper_small: "models--Systran--faster-whisper-small",
  whisper_medium: "models--Systran--faster-whisper-medium",
  whisper_large_v3_turbo: "models--Systran--faster-whisper-large-v3-turbo",
};

let mainWindow = null;
let overlayWindow = null;
let splashWindow = null;
let tray = null;
let isQuitting = false;
let backendProcess = null;
let translateProcess = null;
let translateStartPromise = null;
let folderWatcher = null;
let retentionTimer = null;
let recordingActive = false;
// Raj's llama.cpp runtime is currently Windows-only. Start with the Python ASR
// backend on macOS and Linux so the app launches into a supported model.
let activeModel = process.platform === "win32" ? "raj_0_6b" : "myanmar_asr";
let activeShortcut = DEFAULT_SHORTCUT;
let switchGeneration = 0;
const historyDb = new HistoryDatabase(DB_PATH);

let currentState = {
  ready: false,
  status: "loading",
  model: activeModel,
  message: "Raj 0.6B (မြန်မာ + English) ကို ပြင်ဆင်နေပါတယ်…",
};

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcastStatus(nextState) {
  currentState = { ...currentState, model: activeModel, ...nextState };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("asr:status", currentState);
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send("asr:status", currentState);
  }
}

function resolvePythonExecutable() {
  const candidates = [
    process.env.ECHOTYPE_PYTHON || null,
    path.join(PROJECT_ROOT, ".venv", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, ".venv", "bin", "python"),
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "AppData", "Local", "Programs", "Python", "Python313", "python.exe")
      : null,
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "AppData", "Local", "Programs", "Python", "Python312", "python.exe")
      : null,
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "AppData", "Local", "Programs", "Python", "Python311", "python.exe")
      : null,
  ].filter(Boolean);

  const existing = candidates.filter((candidate) => fs.existsSync(candidate));
  // Prefer an interpreter that actually has the backend packages; a bare Python install
  // would otherwise crash with ModuleNotFoundError.
  for (const candidate of existing) {
    if (pythonHasBackendDeps(candidate)) return candidate;
  }
  if (existing.length > 0) return existing[0];
  return process.platform === "win32" ? "python" : "python3";
}

const pythonDepsCache = new Map();
function pythonHasBackendDeps(exe) {
  if (!pythonDepsCache.has(exe)) {
    const result = spawnSync(exe, ["-c", "import uvicorn, fastapi, numpy"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 10000,
    });
    pythonDepsCache.set(exe, result.status === 0);
  }
  return pythonDepsCache.get(exe);
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: SERVER_HOST });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/** Waits until the previous backend has released the port, so a new server can bind to it. */
async function waitForPortFree(port, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!(await isPortOpen(port))) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

function killProcessTree(proc) {
  return new Promise((resolve) => {
    if (!proc || !proc.pid) {
      resolve();
      return;
    }
    if (process.platform === "win32") {
      execFile("taskkill", ["/pid", String(proc.pid), "/T", "/F"], () => {
        setTimeout(resolve, 350);
      });
    } else {
      try {
        process.kill(proc.pid, "SIGTERM");
      } catch {
        // Already exited.
      }
      setTimeout(resolve, 350);
    }
  });
}

function stopBackend() {
  const proc = backendProcess;
  backendProcess = null;
  return killProcessTree(proc);
}

function stopTranslateServer() {
  const proc = translateProcess;
  translateProcess = null;
  void killProcessTree(proc);
}

async function downloadFile(url, destPath, label, gen) {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.tmp`;
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status}): ${url}`);
  }

  const totalBytes = Number(response.headers.get("content-length") || 0);
  let downloaded = 0;
  let lastPercent = -1;

  const reader = Readable.fromWeb(response.body);
  reader.on("data", (chunk) => {
    if (gen !== switchGeneration) return;
    downloaded += chunk.length;
    if (totalBytes > 0) {
      const percent = Math.floor((downloaded / totalBytes) * 100);
      if (percent !== lastPercent && percent % 5 === 0) {
        lastPercent = percent;
        const mb = (downloaded / (1024 * 1024)).toFixed(1);
        const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
        broadcastStatus({
          ready: false,
          status: "loading",
          message: `${label} ဒေါင်းလုဒ်ဆွဲနေပါတယ် (${percent}% · ${mb}/${totalMb} MB)`,
        });
      }
    }
  });

  await pipeline(reader, fs.createWriteStream(tmpPath));
  await fs.promises.rename(tmpPath, destPath);
}

function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    }
  }
  return null;
}

async function ensureLlamaServer(gen) {
  if (process.platform !== "win32") {
    throw new Error("Raj 0.6B is currently available only on Windows. Select Myanmar ASR or Whisper on macOS.");
  }
  const existing = findFileRecursive(RUNTIME_DIR, "llama-server.exe");
  if (existing) return existing;

  const zipPath = path.join(DATA_ROOT, "runtime", "llama-cpp.zip");
  await downloadFile(LLAMA_ZIP_URL, zipPath, "llama.cpp Runtime", gen);
  if (gen !== switchGeneration) return null;

  broadcastStatus({
    ready: false,
    status: "loading",
    message: "llama.cpp Runtime ကို ဖြည်နေပါတယ်…",
  });

  await fs.promises.mkdir(RUNTIME_DIR, { recursive: true });
  await new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${RUNTIME_DIR.replace(/'/g, "''")}' -Force`,
      ],
      (err) => (err ? reject(err) : resolve())
    );
  });

  await fs.promises.rm(zipPath, { force: true });
  const serverExe = findFileRecursive(RUNTIME_DIR, "llama-server.exe");
  if (!serverExe) {
    throw new Error("llama-server.exe not found after extracting runtime.");
  }
  return serverExe;
}

async function ensureRajModel(gen) {
  const modelPath = path.join(RAJ_MODEL_DIR, "Raj-0.6B-Q8_0.gguf");
  const mmprojPath = path.join(RAJ_MODEL_DIR, "mmproj-Raj-0.6B-Q8_0.gguf");

  if (!fs.existsSync(modelPath) || fs.statSync(modelPath).size === 0) {
    await downloadFile(`${RAJ_GGUF_BASE}/Raj-0.6B-Q8_0.gguf`, modelPath, "Raj-0.6B Model", gen);
  }
  if (gen !== switchGeneration) return null;
  if (!fs.existsSync(mmprojPath) || fs.statSync(mmprojPath).size === 0) {
    await downloadFile(`${RAJ_GGUF_BASE}/mmproj-Raj-0.6B-Q8_0.gguf`, mmprojPath, "Raj-0.6B Audio Encoder", gen);
  }
  return { modelPath, mmprojPath };
}

const MODEL_LABELS = {
  myanmar_asr: "freococo/myanmar_asr",
  raj_0_6b: "Raj 0.6B",
  whisper_small: "Whisper Small",
  whisper_medium: "Whisper Medium",
  whisper_large_v3_turbo: "Whisper Large-v3 Turbo",
};

function getModelLabel(modelId) {
  return MODEL_LABELS[modelId] || modelId;
}

async function pollPythonBackendHealth(gen) {
  if (gen !== switchGeneration || !backendProcess) return;
  const label = getModelLabel(activeModel);
  try {
    const res = await fetch(`${SERVER_URL}/api/health`);
    const data = await res.json();
    if (gen !== switchGeneration) return;
    if (data.model_ready) {
      broadcastStatus({
        ready: true,
        status: "ready",
        message: `အဆင်သင့်ဖြစ်ပါပြီ (${label} · ${(data.device || "cpu").toUpperCase()})`,
      });
      return;
    }
    if (data.status === "error") {
      broadcastStatus({
        ready: false,
        status: "error",
        message: `Model Error: ${data.detail || "Python dependencies ကို စစ်ဆေးပါ။"}`,
      });
      return;
    }
    broadcastStatus({
      ready: false,
      status: "loading",
      message: `${label} ကို ဒေါင်းလုဒ်/ဖွင့်နေပါတယ်…`,
    });
  } catch {
    if (gen !== switchGeneration) return;
    broadcastStatus({
      ready: false,
      status: "loading",
      message: "Python Backend ချိတ်ဆက်နေပါတယ်…",
    });
  }
  setTimeout(() => pollPythonBackendHealth(gen), 1500);
}

async function waitForLlamaHealth(gen, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (gen !== switchGeneration || !backendProcess) return false;
    try {
      const res = await fetch(`${SERVER_URL}/health`);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (!data.status || data.status === "ok") return true;
      }
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error("Timed out waiting for Raj 0.6B llama-server.");
}

async function startModel(modelId) {
  const gen = ++switchGeneration;
  activeModel = MODEL_LABELS[modelId] ? modelId : "myanmar_asr";

  broadcastStatus({
    ready: false,
    status: "loading",
    message: `${getModelLabel(activeModel)} ကို ပြင်ဆင်နေပါတယ်…`,
  });

  await stopBackend();
  if (gen !== switchGeneration) return;
  await waitForPortFree(SERVER_PORT);
  if (gen !== switchGeneration) return;

  if (activeModel !== "raj_0_6b") {
    const pythonExe = resolvePythonExecutable();
    let stderrTail = "";
    const proc = spawn(
      pythonExe,
      ["-m", "uvicorn", "src.backend.server:app", "--host", SERVER_HOST, "--port", String(SERVER_PORT)],
      {
        cwd: BACKEND_CWD,
        env: {
          ...process.env,
          ASR_MODEL_ID: activeModel,
          MYANMAR_ASR_MODEL_DIR: MYANMAR_MODEL_DIR,
          WHISPER_MODEL_DIR: WHISPER_MODEL_DIR,
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    backendProcess = proc;
    proc.stdout.on("data", (chunk) => process.stdout.write(`[myanmar_asr] ${chunk}`));
    proc.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderrTail = (stderrTail + text).slice(-3000);
      process.stderr.write(`[myanmar_asr] ${text}`);
    });
    proc.on("error", (err) => {
      if (gen !== switchGeneration) return;
      broadcastStatus({ ready: false, status: "error", message: `Python မဖွင့်နိုင်ပါ: ${err.message}` });
      backendProcess = null;
    });
    proc.on("exit", (code) => {
      if (gen !== switchGeneration) return;
      if (!currentState.ready && code !== 0 && code !== null) {
        const lastLine = stderrTail
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .pop();
        const hint = lastLine ? `: ${lastLine.slice(0, 240)}` : "";
        broadcastStatus({
          ready: false,
          status: "error",
          message: `Python Backend ရပ်သွားပါတယ် (code ${code})${hint}`,
        });
      }
      backendProcess = null;
    });
    pollPythonBackendHealth(gen);
    return;
  }

  try {
    const serverExe = await ensureLlamaServer(gen);
    if (!serverExe || gen !== switchGeneration) return;
    const rajFiles = await ensureRajModel(gen);
    if (!rajFiles || gen !== switchGeneration) return;

    broadcastStatus({
      ready: false,
      status: "loading",
      message: "Raj 0.6B Model ကို ဖွင့်နေပါတယ်…",
    });

    const proc = spawn(
      serverExe,
      [
        "-m",
        rajFiles.modelPath,
        "--mmproj",
        rajFiles.mmprojPath,
        "--host",
        SERVER_HOST,
        "--port",
        String(SERVER_PORT),
        "-c",
        "4096",
        "-ngl",
        "99",
      ],
      {
        cwd: path.dirname(serverExe),
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    backendProcess = proc;
    proc.stdout.on("data", (chunk) => process.stdout.write(`[raj_0_6b] ${chunk}`));
    proc.stderr.on("data", (chunk) => process.stderr.write(`[raj_0_6b] ${chunk}`));
    proc.on("exit", () => {
      if (backendProcess === proc) backendProcess = null;
    });

    const ok = await waitForLlamaHealth(gen);
    if (ok && gen === switchGeneration) {
      broadcastStatus({
        ready: true,
        status: "ready",
        message: "အဆင်သင့်ဖြစ်ပါပြီ (Raj 0.6B · GGUF)",
      });
    }
  } catch (err) {
    if (gen === switchGeneration) {
      broadcastStatus({
        ready: false,
        status: "error",
        message: `Raj 0.6B Error: ${err.message}`,
      });
    }
  }
}

function waitForReady(timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (currentState.ready) return resolve(true);
      if (currentState.status === "error" || Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, 400);
    };
    tick();
  });
}

function cleanRajOutput(rawText) {
  if (!rawText) return "";
  const marker = "<asr_text>";
  const idx = rawText.indexOf(marker);
  const text = idx !== -1 ? rawText.slice(idx + marker.length) : rawText;
  return text.replace(/<\|.*?\|>/g, "").trim();
}

function normalizeMyanmarSpacing(text) {
  if (!text) return "";
  return String(text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /([\u1000-\u1049\u104C-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF])\s+(?=[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF])/g,
      "$1"
    );
}

/* ---------- Translation server (separate Python process on its own port) ---------- */

async function isTranslateHealthy() {
  try {
    const res = await fetch(`${TRANSLATE_URL}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PYTHON_MISSING_MESSAGE =
  "Python မတွေ့ပါ။ ဘာသာပြန်ရန် Python 3.10+ ကို install လုပ်ပြီး `pip install -r requirements.txt` ကို run ပါ။";
const TRANSLATE_CRASH_MESSAGE =
  "Translation server ရပ်သွားပါတယ်။ Python dependencies (transformers, sentencepiece) ကို စစ်ပါ။";

async function startTranslateServer() {
  if (await isTranslateHealthy()) return;
  let spawnError = null;
  const proc = spawn(
    resolvePythonExecutable(),
    ["-m", "uvicorn", "src.backend.translate_server:app", "--host", SERVER_HOST, "--port", String(TRANSLATE_PORT)],
    {
      cwd: BACKEND_CWD,
      env: { ...process.env, NLLB_MODEL_DIR },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }
  );
  translateProcess = proc;
  let stderrTail = "";
  proc.on("error", (err) => {
    spawnError = err;
  });
  proc.stdout.on("data", (chunk) => process.stdout.write(`[nllb] ${chunk}`));
  proc.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    stderrTail = (stderrTail + text).slice(-3000);
    process.stderr.write(`[nllb] ${text}`);
  });
  proc.on("exit", () => {
    if (translateProcess === proc) translateProcess = null;
  });

  const start = Date.now();
  while (Date.now() - start < 30000) {
    if (await isTranslateHealthy()) return;
    if (spawnError) break;
    if (proc.exitCode !== null) break;
    await sleep(500);
  }
  if (spawnError) {
    throw new Error(PYTHON_MISSING_MESSAGE);
  }
  if (proc.exitCode !== null) {
    const lastLine = stderrTail
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();
    throw new Error(lastLine ? `${TRANSLATE_CRASH_MESSAGE} (${lastLine.slice(0, 240)})` : TRANSLATE_CRASH_MESSAGE);
  }
  throw new Error("Translation server မစနိုင်ပါ။ (30 စက္ကန့်အတွင်း ပြင်ဆင်မပြီးပါ)");
}

function ensureTranslateServer() {
  if (!translateStartPromise) {
    translateStartPromise = startTranslateServer().finally(() => {
      translateStartPromise = null;
    });
  }
  return translateStartPromise;
}

/* ---------- Shortcuts & manual profiles ---------- */

function loadProfiles() {
  try {
    const parsed = JSON.parse(historyDb.getSetting("profiles", "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function safeRegister(accelerator, handler) {
  try {
    return globalShortcut.register(accelerator, handler);
  } catch {
    return false;
  }
}

async function handleShortcut(profile) {
  if (!profile) {
    sendToRenderer("dictation:toggle", { profileId: null });
    return;
  }
  if (!recordingActive && profile.model && profile.model !== activeModel) {
    await startModel(profile.model);
    await waitForReady(180000);
  }
  sendToRenderer("dictation:toggle", { profileId: profile.id });
}

function registerGlobalShortcut(accelerator) {
  globalShortcut.unregisterAll();
  const target = String(accelerator || DEFAULT_SHORTCUT).trim();
  const ok = safeRegister(target, () => void handleShortcut(null));
  if (ok) {
    activeShortcut = target;
    void historyDb.setSetting("global_shortcut", activeShortcut);
  } else if (activeShortcut && activeShortcut !== target) {
    safeRegister(activeShortcut, () => void handleShortcut(null));
  }

  const failedProfiles = [];
  for (const profile of loadProfiles()) {
    if (!profile.shortcut || profile.shortcut === activeShortcut) continue;
    const registered = safeRegister(profile.shortcut, () => void handleShortcut(profile));
    if (!registered) failedProfiles.push(profile.id);
  }
  return { ok, shortcut: activeShortcut, failedProfiles };
}

/* ---------- Retention, models, folder watch ---------- */

async function runRetention() {
  const days = Number(historyDb.getSetting("retention_days", "0"));
  if (days > 0) {
    await historyDb.purgeOlderThan(days);
  }
}

function dirSizeBytes(target) {
  if (!fs.existsSync(target)) return 0;
  const stat = fs.statSync(target);
  if (stat.isFile()) return stat.size;
  let total = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    total += dirSizeBytes(path.join(target, entry.name));
  }
  return total;
}

function modelDefinitions() {
  return [
    { id: "raj_0_6b", label: "aungzaythant/Raj-0.6B (GGUF)", paths: [RAJ_MODEL_DIR] },
    { id: "myanmar_asr", label: "freococo/myanmar_asr", paths: [MYANMAR_MODEL_DIR] },
    ...Object.entries(WHISPER_REPO_DIRS).map(([id, repoDir]) => ({
      id,
      label: MODEL_LABELS[id],
      paths: [path.join(WHISPER_MODEL_DIR, repoDir)],
    })),
    { id: "nllb", label: "NLLB-200 (Translation)", paths: [NLLB_MODEL_DIR] },
  ];
}

async function deleteModelById(id) {
  const definition = modelDefinitions().find((model) => model.id === id);
  if (!definition) throw new Error("Unknown model");
  if (id === activeModel) {
    throw new Error("Active model ကို ဖျက်လို့မရပါ။ အခြား model သို့ အရင်ပြောင်းပါ။");
  }
  if (id === "nllb") stopTranslateServer();
  for (const target of definition.paths) {
    await fs.promises.rm(target, { recursive: true, force: true });
  }
  return { ok: true };
}

function startFolderWatch(folder) {
  if (folderWatcher) {
    folderWatcher.close();
    folderWatcher = null;
  }
  if (!folder || !fs.existsSync(folder)) return false;

  const pending = new Map();
  const seen = new Set();
  folderWatcher = fs.watch(folder, (_eventType, filename) => {
    if (!filename) return;
    const full = path.join(folder, filename.toString());
    if (!AUDIO_EXTENSIONS.has(path.extname(full).toLowerCase())) return;
    clearTimeout(pending.get(full));
    pending.set(
      full,
      setTimeout(async () => {
        pending.delete(full);
        try {
          if (!fs.existsSync(full)) return;
          const stat = fs.statSync(full);
          const key = `${full}|${stat.size}|${stat.mtimeMs}`;
          if (seen.has(key)) return;
          seen.add(key);
          const data = await fs.promises.readFile(full);
          sendToRenderer("batch:file", { name: path.basename(full), data: new Uint8Array(data) });
        } catch {
          // File may still be locked or removed; ignore.
        }
      }, 1500)
    );
  });
  return true;
}

/* ---------- Password field guard (Windows UI Automation) ---------- */

const PASSWORD_CHECK_SCRIPT = [
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName UIAutomationTypes",
  "$f = [System.Windows.Automation.AutomationElement]::FocusedElement",
  "if ($f -ne $null) { $p = $f.GetCurrentPropertyValue([System.Windows.Automation.AutomationElement]::IsPasswordProperty); Write-Output $p }",
].join("; ");

function isFocusedFieldPassword() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve(false);
    const encoded = Buffer.from(PASSWORD_CHECK_SCRIPT, "utf16le").toString("base64");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { windowsHide: true, timeout: 2500 },
      (err, stdout) => {
        if (err) return resolve(false);
        resolve(String(stdout).trim().toLowerCase() === "true");
      }
    );
  });
}

/* ---------- IPC: ASR & transcription ---------- */

ipcMain.handle("asr:get-status", () => currentState);

ipcMain.handle("asr:switch-model", async (_event, modelId) => {
  void startModel(modelId);
  return currentState;
});

ipcMain.handle("asr:transcribe", async (_event, payload) => {
  if (!currentState.ready) {
    throw new Error("Model ကို ဖွင့်နေဆဲဖြစ်ပါတယ်။ ခဏစောင့်ပေးပါ။");
  }

  const wavArrayBuffer = payload?.wavBuffer || payload;
  const sourceName = payload?.sourceName || "audio.wav";
  const sourceType = payload?.sourceType || "file";
  const durationSec = Number(payload?.durationSec || 0);
  const saveHistory = payload?.saveHistory !== false;
  const language = payload?.language || "auto";
  const audioBuffer = Buffer.from(wavArrayBuffer);

  let text = "";
  let segments = [];

  if (activeModel !== "raj_0_6b") {
    const form = new FormData();
    form.append("file", new Blob([audioBuffer], { type: "audio/wav" }), "audio.wav");
    const query = language !== "auto" ? `?language=${encodeURIComponent(language)}` : "";
    const response = await fetch(`${SERVER_URL}/api/transcribe${query}`, {
      method: "POST",
      body: form,
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result?.detail || `Server error (${response.status})`);
    }
    text = (result?.text || "").trim();
    segments = Array.isArray(result?.segments) ? result.segments : [];
  } else {
    const base64Audio = audioBuffer.toString("base64");
    const response = await fetch(`${SERVER_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "raj-0.6b",
        temperature: 0,
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "input_audio",
                input_audio: {
                  data: base64Audio,
                  format: "wav",
                },
              },
            ],
          },
        ],
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result?.error?.message || `Server error (${response.status})`);
    }
    text = cleanRajOutput(result?.choices?.[0]?.message?.content || "");
  }

  text = normalizeMyanmarSpacing(text);

  let command = null;
  if (saveHistory && historyDb.getSetting("commands_enabled", "1") === "1") {
    const parsed = parseCommand(text);
    text = parsed.text;
    command = parsed.command;
  }

  let savedEntry = null;
  if (text && saveHistory) {
    savedEntry = await historyDb.addEntry({
      sourceName,
      sourceType,
      modelName: activeModel,
      durationSec,
      transcript: text,
    });
  }
  return { text, entry: savedEntry, segments, command, durationSec };
});

ipcMain.handle("translate:text", async (_event, payload) => {
  const text = String(payload?.text || "").trim();
  const source = payload?.source === "en" ? "en" : "my";
  const target = payload?.target === "my" ? "my" : "en";
  if (!text) return { text: "" };

  await ensureTranslateServer();
  const response = await fetch(`${TRANSLATE_URL}/api/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, source, target }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result?.detail || `Translate error (${response.status})`);
  }
  return { text: result.text || "" };
});

/* ---------- IPC: history ---------- */

ipcMain.handle("history:list", (_event, opts = {}) => historyDb.listEntries(opts));
ipcMain.handle("history:folders", () => historyDb.listFolders());
ipcMain.handle("history:tags", () => historyDb.listTags());
ipcMain.handle("history:update", (_event, { id, transcript }) => historyDb.updateEntry(id, transcript));
ipcMain.handle("history:set-folder", (_event, { id, folder }) => historyDb.setFolder(id, folder));
ipcMain.handle("history:add-tag", (_event, { id, name }) => historyDb.addTag(id, name));
ipcMain.handle("history:remove-tag", (_event, { id, name }) => historyDb.removeTag(id, name));
ipcMain.handle("history:delete", (_event, id) => historyDb.deleteEntry(id));
ipcMain.handle("history:clear", () => historyDb.clearEntries());

/* ---------- IPC: settings, folders, models ---------- */

ipcMain.handle("settings:get", () => ({ ...historyDb.getAllSettings(), profiles: loadProfiles() }));

ipcMain.handle("settings:set", async (_event, { key, value }) => {
  if (!SETTING_KEYS.includes(key)) throw new Error("Unknown setting");

  let stored;
  if (key === "profiles") {
    stored = JSON.stringify(Array.isArray(value) ? value : []);
  } else if (typeof value === "boolean") {
    stored = value ? "1" : "0";
  } else {
    stored = String(value ?? "");
  }
  await historyDb.setSetting(key, stored);

  let extra = {};
  if (key === "profiles") extra = registerGlobalShortcut(activeShortcut);
  if (key === "retention_days") await runRetention();
  if (key === "folder_watch_path") startFolderWatch(stored);
  return { ok: true, ...extra };
});

ipcMain.handle("dialog:pick-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory"] });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("models:list", () =>
  modelDefinitions().map((model) => {
    const sizeBytes = model.paths.reduce((sum, target) => sum + dirSizeBytes(target), 0);
    return {
      id: model.id,
      label: model.label,
      sizeBytes,
      installed: sizeBytes > 0,
      active: model.id === activeModel,
    };
  })
);

ipcMain.handle("models:delete", (_event, id) => deleteModelById(id));

ipcMain.handle("models:redownload", async (_event, id) => {
  await deleteModelById(id);
  if (id === "nllb") {
    return { ok: true, message: "ဘာသာပြန်ချိန်မှာ ပြန်ဒေါင်းပါမယ်။" };
  }
  void startModel(id);
  return { ok: true };
});

/* ---------- IPC: shortcuts, overlay, paste ---------- */

ipcMain.handle("dictation:get-shortcut", () => ({ shortcut: activeShortcut }));

ipcMain.handle("dictation:set-recording", (_event, value) => {
  recordingActive = Boolean(value);
  return { ok: true };
});

ipcMain.handle("dictation:pause-shortcut", () => {
  globalShortcut.unregisterAll();
  return { ok: true };
});

ipcMain.handle("dictation:set-shortcut", (_event, accelerator) => registerGlobalShortcut(accelerator));

function positionOverlayWindow() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const cursorPoint = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPoint);
  const { x, y, width, height } = display.workArea;
  const [winW, winH] = overlayWindow.getSize();
  const targetX = Math.round(x + (width - winW) / 2);
  const targetY = Math.round(y + height - winH - 28);
  overlayWindow.setPosition(targetX, targetY, false);
}

function createOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;
  overlayWindow = new BrowserWindow({
    width: 400,
    height: 96,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  overlayWindow.setAlwaysOnTop(true, "screen-saver");
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.setIgnoreMouseEvents(true);
  overlayWindow.loadFile(path.join(PROJECT_ROOT, "dist-renderer", "overlay.html"));

  overlayWindow.on("closed", () => {
    overlayWindow = null;
  });

  return overlayWindow;
}

ipcMain.handle("overlay:update", (_event, state) => {
  const win = createOverlayWindow();
  if (!win || win.isDestroyed()) return { ok: false };

  if (state?.visible) {
    positionOverlayWindow();
    if (!win.isVisible()) {
      win.showInactive();
    }
    win.webContents.send("overlay:state", { ...state, shortcut: activeShortcut });
  } else {
    win.webContents.send("overlay:state", { visible: false });
    if (win.isVisible()) {
      win.hide();
    }
  }
  return { ok: true };
});

ipcMain.handle("dictation:paste", async (_event, text) => {
  if (!text) return { ok: false };
  clipboard.writeText(text);
  await new Promise((r) => setTimeout(r, 70));

  if (await isFocusedFieldPassword()) {
    return { ok: false, reason: "password" };
  }

  await new Promise((resolve, reject) => {
    if (process.platform === "win32") {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^v')",
        ],
        { windowsHide: true },
        (err) => (err ? reject(err) : resolve())
      );
    } else if (process.platform === "darwin") {
      execFile(
        "osascript",
        ["-e", 'tell application "System Events" to keystroke "v" using command down'],
        (err) => (err ? reject(err) : resolve())
      );
    } else {
      execFile("xdotool", ["key", "ctrl+v"], (err) => (err ? reject(err) : resolve()));
    }
  });
  return { ok: true };
});

/* ---------- Icons, tray, auto-start ---------- */

function resolveAppIconPath() {
  const candidates = [
    path.join(PROJECT_ROOT, "build", "icon.png"),
    path.join(process.resourcesPath || "", "icon.png"),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function createTrayIcon() {
  const iconCandidates = [
    path.join(PROJECT_ROOT, "build", "tray-icon.png"),
    path.join(process.resourcesPath || "", "tray-icon.png"),
    path.join(PROJECT_ROOT, "build", "icon.png"),
    path.join(process.resourcesPath || "", "icon.png"),
  ];
  for (const candidate of iconCandidates) {
    if (candidate && fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#0284c7"/>
    <rect x="7" y="13" width="3" height="6" rx="1.5" fill="#ffffff"/>
    <rect x="12" y="8" width="3" height="16" rx="1.5" fill="#ffffff"/>
    <rect x="17" y="11" width="3" height="10" rx="1.5" fill="#ffffff"/>
    <rect x="22" y="7" width="3" height="18" rx="1.5" fill="#ffffff"/>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`)
    .resize({ width: 16, height: 16 });
}

function applyAutoStart(enabled) {
  void historyDb.setSetting("auto_start", enabled ? "1" : "0");
  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: ["--hidden"],
    });
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const autoStartEnabled = historyDb.getSetting("auto_start", "1") === "1";
  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Open EchoType",
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        } else {
          createWindow(true);
        }
      },
    },
    {
      label: "Start / Stop Voice Dictation",
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("dictation:toggle", { profileId: null });
        }
      },
    },
    { type: "separator" },
    {
      label: "Auto-Start on Login",
      type: "checkbox",
      checked: autoStartEnabled,
      click: (menuItem) => {
        applyAutoStart(menuItem.checked);
        updateTrayMenu();
      },
    },
    { type: "separator" },
    {
      label: "Quit EchoType",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  if (tray) return;
  tray = new Tray(createTrayIcon());
  tray.setToolTip("EchoType — Offline Voice to Text");
  tray.on("click", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow(true);
      return;
    }
    if (mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  updateTrayMenu();
}

function createSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) return splashWindow;
  splashWindow = new BrowserWindow({
    width: 390,
    height: 280,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    center: true,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splashWindow.loadFile(path.join(PROJECT_ROOT, "dist-renderer", "splash.html"));
  splashWindow.on("closed", () => {
    splashWindow = null;
  });
  return splashWindow;
}

function createWindow(showImmediately = true) {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 420,
    minHeight: 620,
    show: false,
    icon: resolveAppIconPath(),
    backgroundColor: "#0b1120",
    title: "EchoType - Offline Multi-Model Voice to Text",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  if (showImmediately) {
    mainWindow.once("ready-to-show", () => {
      setTimeout(() => {
        if (splashWindow && !splashWindow.isDestroyed()) {
          splashWindow.close();
          splashWindow = null;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        }
      }, 900);
    });
  }

  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(permission === "media" && Boolean(details.mediaTypes?.includes("audio")));
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.destroy();
      overlayWindow = null;
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(PROJECT_ROOT, "dist-renderer", "index.html"));
  }
}

/* ---------- Auto-update (packaged builds only) ---------- */

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch {
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.on("update-available", (info) => sendToRenderer("update:status", { status: "available", version: info.version }));
  autoUpdater.on("update-not-available", () => sendToRenderer("update:status", { status: "latest" }));
  autoUpdater.on("update-downloaded", (info) => sendToRenderer("update:status", { status: "downloaded", version: info.version }));
  autoUpdater.on("error", (err) => sendToRenderer("update:status", { status: "error", message: err.message }));

  ipcMain.handle("update:check", async () => {
    try {
      await autoUpdater.checkForUpdates();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  });
  ipcMain.handle("update:install", () => {
    autoUpdater.quitAndInstall();
    return { ok: true };
  });

  void autoUpdater.checkForUpdates().catch(() => { });
}

/* ---------- App lifecycle ---------- */

app.whenReady().then(async () => {
  await historyDb.init();
  const savedShortcut = historyDb.getSetting("global_shortcut", activeShortcut);
  if (savedShortcut) {
    activeShortcut = savedShortcut;
  }

  const autoStartEnabled = historyDb.getSetting("auto_start", "1") === "1";
  applyAutoStart(autoStartEnabled);

  await runRetention();
  retentionTimer = setInterval(() => void runRetention(), DAY_MS);

  const startHidden = process.argv.includes("--hidden");
  if (!startHidden) {
    createSplashWindow();
  }
  createWindow(!startHidden);
  createOverlayWindow();
  createTray();
  registerGlobalShortcut(activeShortcut);
  startFolderWatch(historyDb.getSetting("folder_watch_path", ""));
  setupAutoUpdater();
  void startModel(activeModel);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(true);
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

app.on("render-process-gone", (_event, _webContents, details) => {
  console.error(`[renderer] process gone: ${details.reason} (exit ${details.exitCode})`);
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("before-quit", () => {
  isQuitting = true;
  if (retentionTimer) clearInterval(retentionTimer);
  if (folderWatcher) folderWatcher.close();
  stopTranslateServer();
  void stopBackend();
});

app.on("window-all-closed", () => {
  if (isQuitting) {
    void stopBackend();
    if (process.platform !== "darwin") app.quit();
  }
});
