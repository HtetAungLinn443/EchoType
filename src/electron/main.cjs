const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");
const { spawn, execFile } = require("node:child_process");
const { app, BrowserWindow, ipcMain, globalShortcut, clipboard, screen, shell, Tray, Menu, nativeImage } = require("electron");
const { HistoryDatabase } = require("./db.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_CWD = app.isPackaged ? process.resourcesPath : PROJECT_ROOT;
const RUNTIME_DIR = app.isPackaged
  ? path.join(app.getPath("userData"), "runtime", "llama-cpp")
  : path.join(PROJECT_ROOT, "runtime", "llama-cpp");
const RAJ_MODEL_DIR = app.isPackaged
  ? path.join(app.getPath("userData"), "models", "raj-0.6b")
  : path.join(PROJECT_ROOT, "models", "raj-0.6b");
const DB_PATH = app.isPackaged
  ? path.join(app.getPath("userData"), "history.sqlite")
  : path.join(PROJECT_ROOT, "data", "history.sqlite");

const LLAMA_ZIP_URL =
  "https://github.com/ggml-org/llama.cpp/releases/download/b13141/llama-b13141-bin-win-cpu-x64.zip";
const RAJ_GGUF_BASE = "https://huggingface.co/aungzaythant/Raj-0.6B/resolve/main/gguf";
const SERVER_HOST = "127.0.0.1";
const SERVER_PORT = 8081;
const SERVER_URL = `http://${SERVER_HOST}:${SERVER_PORT}`;

let mainWindow = null;
let overlayWindow = null;
let splashWindow = null;
let tray = null;
let isQuitting = false;
let backendProcess = null;
let activeModel = "raj_0_6b";
let activeShortcut = "CommandOrControl+Shift+Space";
let switchGeneration = 0;
const historyDb = new HistoryDatabase(DB_PATH);

let currentState = {
  ready: false,
  status: "loading",
  model: activeModel,
  message: "Raj 0.6B (မြန်မာ + English) ကို ပြင်ဆင်နေပါတယ်…",
};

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

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return "python";
}

function stopBackend() {
  return new Promise((resolve) => {
    if (!backendProcess || !backendProcess.pid) {
      backendProcess = null;
      resolve();
      return;
    }
    const pid = backendProcess.pid;
    backendProcess = null;

    if (process.platform === "win32") {
      execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {
        setTimeout(resolve, 350);
      });
    } else {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Already exited.
      }
      setTimeout(resolve, 350);
    }
  });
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
  const existing = findFileRecursive(RUNTIME_DIR, "llama-server.exe");
  if (existing) return existing;

  const zipPath = path.join(PROJECT_ROOT, "runtime", "llama-cpp.zip");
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

  if (activeModel !== "raj_0_6b") {
    const pythonExe = resolvePythonExecutable();
    const proc = spawn(
      pythonExe,
      ["-m", "uvicorn", "src.backend.server:app", "--host", SERVER_HOST, "--port", String(SERVER_PORT)],
      {
        cwd: BACKEND_CWD,
        env: {
          ...process.env,
          ASR_MODEL_ID: activeModel,
          ...(app.isPackaged
            ? {
              MYANMAR_ASR_MODEL_DIR: path.join(app.getPath("userData"), "models", "myanmar_asr"),
              WHISPER_MODEL_DIR: path.join(app.getPath("userData"), "models", "whisper"),
            }
            : {}),
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    backendProcess = proc;
    proc.stdout.on("data", (chunk) => process.stdout.write(`[myanmar_asr] ${chunk}`));
    proc.stderr.on("data", (chunk) => process.stderr.write(`[myanmar_asr] ${chunk}`));
    proc.on("error", (err) => {
      if (gen !== switchGeneration) return;
      broadcastStatus({ ready: false, status: "error", message: `Python မဖွင့်နိုင်ပါ: ${err.message}` });
      backendProcess = null;
    });
    proc.on("exit", (code) => {
      if (gen !== switchGeneration) return;
      if (!currentState.ready && code !== 0 && code !== null) {
        broadcastStatus({
          ready: false,
          status: "error",
          message: `Python Backend ရပ်သွားပါတယ် (code ${code})။`,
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
  const audioBuffer = Buffer.from(wavArrayBuffer);

  let text = "";

  if (activeModel !== "raj_0_6b") {
    const form = new FormData();
    form.append("file", new Blob([audioBuffer], { type: "audio/wav" }), "audio.wav");
    const response = await fetch(`${SERVER_URL}/api/transcribe`, {
      method: "POST",
      body: form,
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result?.detail || `Server error (${response.status})`);
    }
    text = (result?.text || "").trim();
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
  return { text, entry: savedEntry };
});

ipcMain.handle("history:list", (_event, { limit, search } = {}) => historyDb.listEntries(limit, search));
ipcMain.handle("history:update", (_event, { id, transcript }) => historyDb.updateEntry(id, transcript));
ipcMain.handle("history:delete", (_event, id) => historyDb.deleteEntry(id));
ipcMain.handle("history:clear", () => historyDb.clearEntries());

function registerGlobalShortcut(accelerator) {
  globalShortcut.unregisterAll();
  const target = String(accelerator || "CommandOrControl+Shift+Space").trim();
  let ok = false;
  try {
    ok = globalShortcut.register(target, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("dictation:toggle");
      }
    });
  } catch {
    ok = false;
  }

  if (ok) {
    activeShortcut = target;
    void historyDb.setSetting("global_shortcut", activeShortcut);
  } else if (activeShortcut && activeShortcut !== target) {
    try {
      globalShortcut.register(activeShortcut, () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("dictation:toggle");
        }
      });
    } catch {
      // Ignore fallback error.
    }
  }
  return { ok, shortcut: activeShortcut };
}

ipcMain.handle("dictation:get-shortcut", () => ({ shortcut: activeShortcut }));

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
          mainWindow.webContents.send("dictation:toggle");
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

app.whenReady().then(async () => {
  await historyDb.init();
  const savedShortcut = historyDb.getSetting("global_shortcut", activeShortcut);
  if (savedShortcut) {
    activeShortcut = savedShortcut;
  }

  const autoStartEnabled = historyDb.getSetting("auto_start", "1") === "1";
  applyAutoStart(autoStartEnabled);

  const startHidden = process.argv.includes("--hidden");
  if (!startHidden) {
    createSplashWindow();
  }
  createWindow(!startHidden);
  createOverlayWindow();
  createTray();
  registerGlobalShortcut(activeShortcut);
  void startModel(activeModel);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(true);
    } else if (mainWindow) {
      mainWindow.show();
    }
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("before-quit", () => {
  isQuitting = true;
  void stopBackend();
});

app.on("window-all-closed", () => {
  if (isQuitting) {
    void stopBackend();
    if (process.platform !== "darwin") app.quit();
  }
});
