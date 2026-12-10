/// <reference types="vite/client" />

export type UiLang = "my" | "en";
export type ProfileLanguage = "auto" | "my" | "en";
export type VoiceCommand = "stop" | "newline" | "delete_last_sentence" | "copy";

export interface AsrStatus {
  ready: boolean;
  status: "loading" | "ready" | "error";
  model: string;
  message: string;
}

export interface HistoryEntry {
  id: number;
  source_name: string;
  source_type: string;
  model_name: string;
  duration_sec: number;
  transcript: string;
  created_at: string;
  folder: string;
  tags: string | null;
}

export interface TranscribeSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribeResult {
  text: string;
  entry: HistoryEntry | null;
  segments: TranscribeSegment[];
  command: VoiceCommand | null;
  durationSec: number;
}

export interface OverlayState {
  visible: boolean;
  phase?: "recording" | "transcribing" | "done" | "error";
  timer?: string;
  text?: string;
  level?: number;
  shortcut?: string;
  lang?: UiLang;
}

export interface Profile {
  id: string;
  name: string;
  shortcut: string;
  model: string;
  language: ProfileLanguage;
}

export interface AppSettings {
  ui_language?: string;
  commands_enabled?: string;
  retention_days?: string;
  folder_watch_path?: string;
  global_shortcut?: string;
  auto_start?: string;
  profiles: Profile[];
}

export interface ModelInfo {
  id: string;
  label: string;
  sizeBytes: number;
  installed: boolean;
  active: boolean;
}

export interface UpdateStatus {
  status: "available" | "latest" | "downloaded" | "error";
  version?: string;
  message?: string;
}

export interface BatchFilePayload {
  name: string;
  data: Uint8Array;
}

export interface RajAppApi {
  getStatus: () => Promise<AsrStatus>;
  switchModel: (modelId: string) => Promise<AsrStatus>;
  onStatus: (callback: (state: AsrStatus) => void) => () => void;
  transcribe: (payload: {
    wavBuffer: ArrayBuffer;
    sourceName: string;
    sourceType: "mic" | "file";
    durationSec: number;
    saveHistory?: boolean;
    language?: string;
  }) => Promise<TranscribeResult>;
  translate: (payload: { text: string; source: UiLang; target: UiLang }) => Promise<{ text: string }>;
  onDictationToggle: (callback: (payload: { profileId: string | null }) => void) => () => void;
  setRecordingState: (recording: boolean) => Promise<{ ok: boolean }>;
  getShortcut: () => Promise<{ shortcut: string }>;
  pauseShortcut: () => Promise<{ ok: boolean }>;
  setShortcut: (
    accelerator: string
  ) => Promise<{ ok: boolean; shortcut: string; failedProfiles?: string[] }>;
  updateOverlay: (state: OverlayState) => Promise<{ ok: boolean }>;
  onOverlayState: (callback: (state: OverlayState) => void) => () => void;
  pasteText: (text: string) => Promise<{ ok: boolean; reason?: "password" }>;
  historyList: (opts?: { limit?: number; search?: string; folder?: string; tag?: string }) => Promise<HistoryEntry[]>;
  historyFolders: () => Promise<string[]>;
  historyTags: () => Promise<string[]>;
  historyUpdate: (id: number, transcript: string) => Promise<HistoryEntry | null>;
  historySetFolder: (id: number, folder: string) => Promise<HistoryEntry | null>;
  historyAddTag: (id: number, name: string) => Promise<HistoryEntry | null>;
  historyRemoveTag: (id: number, name: string) => Promise<HistoryEntry | null>;
  historyDelete: (id: number) => Promise<void>;
  historyClear: () => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  setSetting: (
    key: string,
    value: unknown
  ) => Promise<{ ok: boolean; shortcut?: string; failedProfiles?: string[] }>;
  pickFolder: () => Promise<string | null>;
  listModels: () => Promise<ModelInfo[]>;
  deleteModel: (id: string) => Promise<{ ok: boolean }>;
  redownloadModel: (id: string) => Promise<{ ok: boolean; message?: string }>;
  onBatchFile: (callback: (payload: BatchFilePayload) => void) => () => void;
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void;
  checkForUpdates: () => Promise<{ ok: boolean; message?: string }>;
  installUpdate: () => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    rajApp: RajAppApi;
  }
}
