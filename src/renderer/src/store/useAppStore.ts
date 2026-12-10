import { create } from "zustand";
import type {
  AppSettings,
  AsrStatus,
  Profile,
  TranscribeSegment,
  UiLang,
  UpdateStatus,
} from "../types/electron";

export interface SelectedAudio {
  file: File;
  label: string;
}

export interface ToastMessage {
  text: string;
  isError?: boolean;
}

export type QueueStatus = "queued" | "running" | "done" | "empty" | "error";

export interface QueueItem {
  id: string;
  name: string;
  file: File;
  language: string;
  status: QueueStatus;
  text?: string;
  error?: string;
}

interface AppState {
  modelStatus: AsrStatus;
  selectedModel: string;
  selectedMicId: string;
  realtimeLive: boolean;
  shortcut: string;
  capturingShortcut: boolean;
  recording: boolean;
  busy: boolean;
  recordTimer: string;
  audioLevel: number;
  selectedAudio: SelectedAudio | null;
  transcript: string;
  transcriptState: string;
  activeHistoryId: number | null;
  historySearch: string;
  historyFolder: string;
  historyTag: string;
  feedback: { text: string; isError: boolean } | null;
  toast: ToastMessage | null;

  uiLanguage: UiLang;
  commandsEnabled: boolean;
  retentionDays: string;
  folderWatchPath: string;
  profiles: Profile[];
  activeProfileId: string | null;
  settingsOpen: boolean;
  queue: QueueItem[];
  queueRunning: boolean;
  lastSegments: TranscribeSegment[];
  lastDurationSec: number;
  translateSource: UiLang;
  translateTarget: UiLang;
  translation: string;
  updateStatus: UpdateStatus | null;

  setModelStatus: (status: AsrStatus) => void;
  setSelectedModel: (model: string) => void;
  setSelectedMicId: (micId: string) => void;
  setRealtimeLive: (enabled: boolean) => void;
  setShortcut: (shortcut: string) => void;
  setCapturingShortcut: (capturing: boolean) => void;
  setRecording: (recording: boolean) => void;
  setBusy: (busy: boolean) => void;
  setRecordTimer: (timer: string) => void;
  setAudioLevel: (level: number) => void;
  setSelectedAudio: (audio: SelectedAudio | null) => void;
  setTranscript: (text: string) => void;
  setTranscriptState: (state: string) => void;
  setActiveHistoryId: (id: number | null) => void;
  setHistorySearch: (search: string) => void;
  setHistoryFolder: (folder: string) => void;
  setHistoryTag: (tag: string) => void;
  setFeedback: (text: string, isError?: boolean) => void;
  showToast: (text: string, isError?: boolean) => void;

  hydrateSettings: (settings: AppSettings) => void;
  setUiLanguage: (lang: UiLang) => void;
  setCommandsEnabled: (enabled: boolean) => void;
  setRetentionDays: (days: string) => void;
  setFolderWatchPath: (path: string) => void;
  setProfiles: (profiles: Profile[]) => void;
  setActiveProfileId: (id: string | null) => void;
  setSettingsOpen: (open: boolean) => void;
  enqueue: (items: QueueItem[]) => void;
  updateQueueItem: (id: string, patch: Partial<QueueItem>) => void;
  clearFinishedQueue: () => void;
  setQueueRunning: (running: boolean) => void;
  setLastSegments: (segments: TranscribeSegment[]) => void;
  setLastDurationSec: (duration: number) => void;
  setTranslateSource: (lang: UiLang) => void;
  setTranslateTarget: (lang: UiLang) => void;
  setTranslation: (text: string) => void;
  setUpdateStatus: (status: UpdateStatus | null) => void;
}

let toastTimer: number | null = null;

export const useAppStore = create<AppState>((set) => ({
  modelStatus: {
    ready: false,
    status: "loading",
    model: "raj_0_6b",
    message: "Raj 0.6B (မြန်မာ + English) ကို ပြင်ဆင်နေပါတယ်…",
  },
  selectedModel: "raj_0_6b",
  selectedMicId: localStorage.getItem("echotype_mic_id") || "default",
  realtimeLive: true,
  shortcut: "CommandOrControl+Shift+Space",
  capturingShortcut: false,
  recording: false,
  busy: false,
  recordTimer: "00:00",
  audioLevel: 0.12,
  selectedAudio: null,
  transcript: "",
  transcriptState: "READY",
  activeHistoryId: null,
  historySearch: "",
  historyFolder: "",
  historyTag: "",
  feedback: null,
  toast: null,

  uiLanguage: "my",
  commandsEnabled: true,
  retentionDays: "0",
  folderWatchPath: "",
  profiles: [],
  activeProfileId: null,
  settingsOpen: false,
  queue: [],
  queueRunning: false,
  lastSegments: [],
  lastDurationSec: 0,
  translateSource: "my",
  translateTarget: "en",
  translation: "",
  updateStatus: null,

  setModelStatus: (modelStatus) =>
    set((s) => ({
      modelStatus,
      selectedModel: modelStatus.model || s.selectedModel,
    })),
  setSelectedModel: (selectedModel) => set({ selectedModel }),
  setSelectedMicId: (selectedMicId) => {
    localStorage.setItem("echotype_mic_id", selectedMicId);
    set({ selectedMicId });
  },
  setRealtimeLive: (realtimeLive) => set({ realtimeLive }),
  setShortcut: (shortcut) => set({ shortcut }),
  setCapturingShortcut: (capturingShortcut) => set({ capturingShortcut }),
  setRecording: (recording) => set({ recording }),
  setBusy: (busy) => set({ busy }),
  setRecordTimer: (recordTimer) => set({ recordTimer }),
  setAudioLevel: (audioLevel) => set({ audioLevel }),
  setSelectedAudio: (selectedAudio) => set({ selectedAudio }),
  setTranscript: (transcript) => set({ transcript }),
  setTranscriptState: (transcriptState) => set({ transcriptState }),
  setActiveHistoryId: (activeHistoryId) => set({ activeHistoryId }),
  setHistorySearch: (historySearch) => set({ historySearch }),
  setHistoryFolder: (historyFolder) => set({ historyFolder }),
  setHistoryTag: (historyTag) => set({ historyTag }),
  setFeedback: (text, isError = false) =>
    set({ feedback: text ? { text, isError } : null }),
  showToast: (text, isError = false) => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toast: { text, isError } });
    toastTimer = window.setTimeout(() => {
      set({ toast: null });
    }, 2600);
  },

  hydrateSettings: (settings) =>
    set({
      uiLanguage: settings.ui_language === "en" ? "en" : "my",
      commandsEnabled: settings.commands_enabled !== "0",
      retentionDays: settings.retention_days ?? "0",
      folderWatchPath: settings.folder_watch_path ?? "",
      profiles: Array.isArray(settings.profiles) ? settings.profiles : [],
    }),
  setUiLanguage: (uiLanguage) => set({ uiLanguage }),
  setCommandsEnabled: (commandsEnabled) => set({ commandsEnabled }),
  setRetentionDays: (retentionDays) => set({ retentionDays }),
  setFolderWatchPath: (folderWatchPath) => set({ folderWatchPath }),
  setProfiles: (profiles) => set({ profiles }),
  setActiveProfileId: (activeProfileId) => set({ activeProfileId }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  enqueue: (items) => set((s) => ({ queue: [...s.queue, ...items] })),
  updateQueueItem: (id, patch) =>
    set((s) => ({
      queue: s.queue.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    })),
  clearFinishedQueue: () =>
    set((s) => ({
      queue: s.queue.filter((item) => item.status === "queued" || item.status === "running"),
    })),
  setQueueRunning: (queueRunning) => set({ queueRunning }),
  setLastSegments: (lastSegments) => set({ lastSegments }),
  setLastDurationSec: (lastDurationSec) => set({ lastDurationSec }),
  setTranslateSource: (translateSource) => set({ translateSource }),
  setTranslateTarget: (translateTarget) => set({ translateTarget }),
  setTranslation: (translation) => set({ translation }),
  setUpdateStatus: (updateStatus) => set({ updateStatus }),
}));
