import { queryClient } from "../queryClient";
import { useAppStore, type QueueItem } from "../store/useAppStore";
import type { TranscribeResult } from "../types/electron";
import { convertTo16kWavBuffer } from "../utils/audio";

export function getActiveLanguage(): string {
  const { profiles, activeProfileId } = useAppStore.getState();
  return profiles.find((profile) => profile.id === activeProfileId)?.language ?? "auto";
}

export async function runTranscription(
  file: File,
  opts: { sourceType: "mic" | "file"; language: string; saveHistory?: boolean }
): Promise<TranscribeResult> {
  const { wavBuffer, durationSec } = await convertTo16kWavBuffer(file);
  return window.rajApp.transcribe({
    wavBuffer,
    sourceName: file.name,
    sourceType: opts.sourceType,
    durationSec,
    saveHistory: opts.saveHistory ?? true,
    language: opts.language,
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function waitForModelReady(timeoutMs = 180000): Promise<boolean> {
  const start = Date.now();
  while (!useAppStore.getState().modelStatus.ready) {
    if (useAppStore.getState().modelStatus.status === "error" || Date.now() - start > timeoutMs) {
      return false;
    }
    await sleep(500);
  }
  return true;
}

let queueProcessing = false;

/** Processes queued files one at a time. Re-entrant calls are ignored while a run is active. */
export async function processQueue(): Promise<void> {
  if (queueProcessing) return;
  queueProcessing = true;
  const store = useAppStore.getState();
  store.setQueueRunning(true);

  try {
    for (;;) {
      const next = useAppStore
        .getState()
        .queue.find((item: QueueItem) => item.status === "queued");
      if (!next) break;

      const current = useAppStore.getState();
      current.updateQueueItem(next.id, { status: "running" });
      try {
        const ready = await waitForModelReady();
        if (!ready) throw new Error("Model ကို ဖွင့်မရပါ။");

        const result = await runTranscription(next.file, { sourceType: "file", language: next.language });
        if (result.text) {
          current.updateQueueItem(next.id, { status: "done", text: result.text });
          current.setTranscript(result.text);
          current.setActiveHistoryId(result.entry?.id ?? null);
          current.setLastSegments(result.segments);
          current.setLastDurationSec(result.durationSec);
          current.setTranscriptState(`BATCH · ${next.name}`);
        } else {
          current.updateQueueItem(next.id, { status: "empty" });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed";
        useAppStore.getState().updateQueueItem(next.id, { status: "error", error: message });
      }
    }
  } finally {
    queueProcessing = false;
    useAppStore.getState().setQueueRunning(false);
    void queryClient.invalidateQueries({ queryKey: ["history"] });
  }
}

export function enqueueFiles(files: File[]): void {
  if (files.length === 0) return;
  const language = getActiveLanguage();
  const items: QueueItem[] = files.map((file) => ({
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
    name: file.name,
    file,
    language,
    status: "queued",
  }));
  useAppStore.getState().enqueue(items);
  void processQueue();
}
