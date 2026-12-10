import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Header } from "./components/Header";
import { HistoryPanel } from "./components/HistoryPanel";
import { QueuePanel } from "./components/QueuePanel";
import { RecordPanel } from "./components/RecordPanel";
import { SettingsDialog } from "./components/SettingsDialog";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { enqueueFiles } from "./services/transcription";
import { useAppStore } from "./store/useAppStore";

export function App() {
  const setModelStatus = useAppStore((s) => s.setModelStatus);
  const setShortcut = useAppStore((s) => s.setShortcut);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const hydrateSettings = useAppStore((s) => s.hydrateSettings);
  const setUpdateStatus = useAppStore((s) => s.setUpdateStatus);
  const toast = useAppStore((s) => s.toast);
  const uiLanguage = useAppStore((s) => s.uiLanguage);

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => window.rajApp.getSettings(),
  });

  useEffect(() => {
    if (settings) hydrateSettings(settings);
  }, [settings, hydrateSettings]);

  useEffect(() => {
    document.documentElement.lang = uiLanguage === "en" ? "en" : "my";
  }, [uiLanguage]);

  useEffect(() => {
    const handleStatus = (state: Parameters<typeof setModelStatus>[0]) => {
      setModelStatus(state);
      if (state.status === "error") {
        setFeedback(state.message || "Model ဖွင့်မရပါ။", true);
      }
    };

    const unsubStatus = window.rajApp.onStatus(handleStatus);
    void window.rajApp.getStatus().then(handleStatus);
    void window.rajApp.getShortcut().then(({ shortcut }) => setShortcut(shortcut));

    const unsubBatch = window.rajApp.onBatchFile(({ name, data }) => {
      const file = new File([new Uint8Array(data)], name, { type: "application/octet-stream" });
      enqueueFiles([file]);
    });
    const unsubUpdate = window.rajApp.onUpdateStatus((status) => setUpdateStatus(status));

    return () => {
      unsubStatus();
      unsubBatch();
      unsubUpdate();
    };
  }, [setModelStatus, setShortcut, setFeedback, setUpdateStatus]);

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-5 px-6 py-6">
      <Header />

      <section className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-[1fr_1.15fr]">
        <RecordPanel />
        <TranscriptPanel />
      </section>

      <QueuePanel />

      <HistoryPanel />

      <footer className="flex flex-wrap items-center justify-center gap-2 pt-1 pb-2 text-xs text-slate-400">
        <span>
          Developed by <strong className="font-semibold text-slate-200">Philo Tech</strong>
        </span>
        <span className="opacity-40">·</span>
        <span>
          Developer: <strong className="font-semibold text-slate-200">Htet Aung Linn</strong>
        </span>
        <span className="opacity-40">·</span>
        <a
          href="https://htetaunglinn.com"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-sky-400 hover:underline"
        >
          htetaunglinn.com
        </a>
      </footer>

      <SettingsDialog />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-6 bottom-6 z-[60] rounded-xl border bg-slate-900/95 px-4 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur-md ${
            toast.isError ? "border-rose-500/50 text-rose-200" : "border-sky-400/50 text-slate-100"
          }`}
        >
          {toast.text}
        </div>
      )}
    </main>
  );
}
