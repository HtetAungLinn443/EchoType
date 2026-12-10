import { create } from "zustand";
import type { AsrStatus } from "../types/electron";

export interface SelectedAudio {
  file: File;
  label: string;
}

export interface ToastMessage {
  text: string;
  isError?: boolean;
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
  feedback: { text: string; isError: boolean } | null;
  toast: ToastMessage | null;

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
  setFeedback: (text: string, isError?: boolean) => void;
  showToast: (text: string, isError?: boolean) => void;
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
  feedback: null,
  toast: null,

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
  setFeedback: (text, isError = false) =>
    set({ feedback: text ? { text, isError } : null }),
  showToast: (text, isError = false) => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toast: { text, isError } });
    toastTimer = window.setTimeout(() => {
      set({ toast: null });
    }, 2600);
  },
}));
