/// <reference types="vite/client" />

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
}

export interface OverlayState {
  visible: boolean;
  phase?: "recording" | "transcribing" | "done" | "error";
  timer?: string;
  text?: string;
  level?: number;
  shortcut?: string;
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
  }) => Promise<{ text: string; entry: HistoryEntry | null }>;
  onDictationToggle: (callback: () => void) => () => void;
  getShortcut: () => Promise<{ shortcut: string }>;
  pauseShortcut: () => Promise<{ ok: boolean }>;
  setShortcut: (accelerator: string) => Promise<{ ok: boolean; shortcut: string }>;
  updateOverlay: (state: OverlayState) => Promise<{ ok: boolean }>;
  onOverlayState: (callback: (state: OverlayState) => void) => () => void;
  pasteText: (text: string) => Promise<{ ok: boolean }>;
  historyList: (opts?: { limit?: number; search?: string }) => Promise<HistoryEntry[]>;
  historyUpdate: (id: number, transcript: string) => Promise<HistoryEntry | null>;
  historyDelete: (id: number) => Promise<void>;
  historyClear: () => Promise<void>;
}

declare global {
  interface Window {
    rajApp: RajAppApi;
  }
}
