import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FiCheck, FiCopy, FiDownload, FiTrash2 } from "react-icons/fi";
import { useAppStore } from "../store/useAppStore";

export function TranscriptPanel() {
  const queryClient = useQueryClient();
  const transcript = useAppStore((s) => s.transcript);
  const transcriptState = useAppStore((s) => s.transcriptState);
  const activeHistoryId = useAppStore((s) => s.activeHistoryId);
  const setTranscript = useAppStore((s) => s.setTranscript);
  const setTranscriptState = useAppStore((s) => s.setTranscriptState);
  const setActiveHistoryId = useAppStore((s) => s.setActiveHistoryId);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const showToast = useAppStore((s) => s.showToast);

  const saveEditMutation = useMutation({
    mutationFn: async () => {
      if (activeHistoryId === null) return null;
      return window.rajApp.historyUpdate(activeHistoryId, transcript);
    },
    onSuccess: () => {
      showToast("ပြင်ဆင်ထားသော စာသားကို သိမ်းပြီးပါပြီ");
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const hasText = Boolean(transcript.trim());

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(transcript);
      showToast("စာသားကို Copy ကူးပြီးပါပြီ");
    } catch {
      showToast("Copy ကူးမရပါ", true);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([transcript], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "echotype-transcript.txt";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    setActiveHistoryId(null);
    setTranscript("");
    setTranscriptState("READY");
    setFeedback("");
  };

  return (
    <section
      aria-labelledby="transcript-title"
      className="flex flex-col gap-4 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-sky-400">
            02 · TRANSCRIPT
          </span>
          <h2 id="transcript-title" className="mt-1 text-lg font-bold text-slate-50">
            စာသားရလဒ်
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeHistoryId !== null && (
            <button
              type="button"
              onClick={() => saveEditMutation.mutate()}
              disabled={saveEditMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
            >
              <FiCheck className="h-3.5 w-3.5" />
              Save Edit
            </button>
          )}
          <button
            type="button"
            disabled={!hasText}
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiTrash2 className="h-3.5 w-3.5" />
            Clear
          </button>
          <button
            type="button"
            disabled={!hasText}
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiCopy className="h-3.5 w-3.5" />
            Copy
          </button>
          <button
            type="button"
            disabled={!hasText}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiDownload className="h-3.5 w-3.5" />
            .txt
          </button>
        </div>
      </div>

      <textarea
        lang="my"
        spellCheck={false}
        value={transcript}
        onChange={(e) => setTranscript(e.target.value)}
        placeholder="ပြောင်းထားတဲ့ မြန်မာ + English စာသား ဒီနေရာမှာ ပေါ်လာပါမယ်။ လိုသလို ပြင်ဆင်နိုင်ပါတယ်။"
        className="min-h-[380px] flex-1 resize-none rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-[1.05rem] leading-8 text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-400/70"
      />

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span className="font-bold tracking-wide text-sky-400">{transcriptState}</span>
        <span>{transcript.length.toLocaleString()} characters</span>
      </div>
    </section>
  );
}
