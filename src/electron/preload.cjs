const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rajApp", {
  getStatus: () => ipcRenderer.invoke("asr:get-status"),
  switchModel: (modelId) => ipcRenderer.invoke("asr:switch-model", modelId),
  onStatus: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("asr:status", handler);
    return () => ipcRenderer.removeListener("asr:status", handler);
  },
  transcribe: (payload) => ipcRenderer.invoke("asr:transcribe", payload),
  onDictationToggle: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("dictation:toggle", handler);
    return () => ipcRenderer.removeListener("dictation:toggle", handler);
  },
  getShortcut: () => ipcRenderer.invoke("dictation:get-shortcut"),
  pauseShortcut: () => ipcRenderer.invoke("dictation:pause-shortcut"),
  setShortcut: (accelerator) => ipcRenderer.invoke("dictation:set-shortcut", accelerator),
  updateOverlay: (state) => ipcRenderer.invoke("overlay:update", state),
  onOverlayState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("overlay:state", handler);
    return () => ipcRenderer.removeListener("overlay:state", handler);
  },
  pasteText: (text) => ipcRenderer.invoke("dictation:paste", text),
  historyList: (opts) => ipcRenderer.invoke("history:list", opts),
  historyUpdate: (id, transcript) => ipcRenderer.invoke("history:update", { id, transcript }),
  historyDelete: (id) => ipcRenderer.invoke("history:delete", id),
  historyClear: () => ipcRenderer.invoke("history:clear"),
});
