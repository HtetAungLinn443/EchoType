const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("rajApp", {
  getStatus: () => ipcRenderer.invoke("asr:get-status"),
  switchModel: (modelId) => ipcRenderer.invoke("asr:switch-model", modelId),
  onStatus: (callback) => subscribe("asr:status", callback),
  transcribe: (payload) => ipcRenderer.invoke("asr:transcribe", payload),
  translate: (payload) => ipcRenderer.invoke("translate:text", payload),
  onDictationToggle: (callback) => subscribe("dictation:toggle", callback),
  setRecordingState: (recording) => ipcRenderer.invoke("dictation:set-recording", recording),
  getShortcut: () => ipcRenderer.invoke("dictation:get-shortcut"),
  pauseShortcut: () => ipcRenderer.invoke("dictation:pause-shortcut"),
  setShortcut: (accelerator) => ipcRenderer.invoke("dictation:set-shortcut", accelerator),
  updateOverlay: (state) => ipcRenderer.invoke("overlay:update", state),
  onOverlayState: (callback) => subscribe("overlay:state", callback),
  pasteText: (text) => ipcRenderer.invoke("dictation:paste", text),
  historyList: (opts) => ipcRenderer.invoke("history:list", opts),
  historyFolders: () => ipcRenderer.invoke("history:folders"),
  historyTags: () => ipcRenderer.invoke("history:tags"),
  historyUpdate: (id, transcript) => ipcRenderer.invoke("history:update", { id, transcript }),
  historySetFolder: (id, folder) => ipcRenderer.invoke("history:set-folder", { id, folder }),
  historyAddTag: (id, name) => ipcRenderer.invoke("history:add-tag", { id, name }),
  historyRemoveTag: (id, name) => ipcRenderer.invoke("history:remove-tag", { id, name }),
  historyDelete: (id) => ipcRenderer.invoke("history:delete", id),
  historyClear: () => ipcRenderer.invoke("history:clear"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSetting: (key, value) => ipcRenderer.invoke("settings:set", { key, value }),
  pickFolder: () => ipcRenderer.invoke("dialog:pick-folder"),
  listModels: () => ipcRenderer.invoke("models:list"),
  deleteModel: (id) => ipcRenderer.invoke("models:delete", id),
  redownloadModel: (id) => ipcRenderer.invoke("models:redownload", id),
  onBatchFile: (callback) => subscribe("batch:file", callback),
  onUpdateStatus: (callback) => subscribe("update:status", callback),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
});
