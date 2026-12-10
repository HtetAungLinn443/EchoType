import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FiCopy, FiSearch, FiTrash2 } from "react-icons/fi";
import { useAppStore } from "../store/useAppStore";

const MODEL_LABELS: Record<string, string> = {
  myanmar_asr: "myanmar_asr",
  raj_0_6b: "Raj-0.6B",
  whisper_small: "Whisper Small",
  whisper_medium: "Whisper Medium",
  whisper_large_v3_turbo: "Whisper Turbo",
};

export function HistoryPanel() {
  const queryClient = useQueryClient();
  const search = useAppStore((s) => s.historySearch);
  const activeHistoryId = useAppStore((s) => s.activeHistoryId);
  const setSearch = useAppStore((s) => s.setHistorySearch);
  const setActiveHistoryId = useAppStore((s) => s.setActiveHistoryId);
  const setTranscript = useAppStore((s) => s.setTranscript);
  const setTranscriptState = useAppStore((s) => s.setTranscriptState);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const showToast = useAppStore((s) => s.showToast);

  const { data: entries = [] } = useQuery({
    queryKey: ["history", search],
    queryFn: () => window.rajApp.historyList({ limit: 50, search }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => window.rajApp.historyDelete(id),
    onSuccess: (_data, id) => {
      if (activeHistoryId === id) setActiveHistoryId(null);
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const clearAllMutation = useMutation({
    mutationFn: () => window.rajApp.historyClear(),
    onSuccess: () => {
      setActiveHistoryId(null);
      showToast("မှတ်တမ်းအားလုံးကို ဖျက်ပြီးပါပြီ");
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  return (
    <section
      aria-labelledby="history-title"
      className="flex flex-col gap-4 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-sky-400">
            03 · SQLITE HISTORY
          </span>
          <h2 id="history-title" className="mt-1 text-lg font-bold text-slate-50">
            မှတ်တမ်းများ
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-1.5 text-slate-400 focus-within:border-sky-400/70">
            <FiSearch className="h-3.5 w-3.5" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="မှတ်တမ်းရှာရန်…"
              aria-label="Search history"
              className="w-44 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
            />
          </div>
          <button
            type="button"
            disabled={entries.length === 0 || clearAllMutation.isPending}
            onClick={() => clearAllMutation.mutate()}
            className="rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Clear All
          </button>
        </div>
      </div>

      <div className="custom-scroll flex max-h-72 flex-col gap-2.5 overflow-y-auto pr-1">
        {entries.length === 0 ? (
          <p className="py-2 text-sm text-slate-400">
            {search.trim()
              ? "ရှာဖွေမှုနှင့် ကိုက်ညီသော မှတ်တမ်းမတွေ့ပါ။"
              : "မှတ်တမ်းမရှိသေးပါ။ စာသားပြောင်းပြီးပါက SQLite ထဲမှာ အလိုအလျောက် သိမ်းပေးပါမယ်။"}
          </p>
        ) : (
          entries.map((item) => (
            <div
              key={item.id}
              onClick={() => {
                setActiveHistoryId(item.id);
                setTranscript(item.transcript);
                setTranscriptState(`HISTORY #${item.id} · ${item.duration_sec}s`);
                setFeedback("မှတ်တမ်းကို ဖွင့်ထားပါတယ်။ ပြင်ဆင်ပြီး Save Edit နှိပ်နိုင်ပါတယ်။");
              }}
              className={`flex cursor-pointer items-start justify-between gap-3 rounded-2xl border p-3.5 transition ${item.id === activeHistoryId
                  ? "border-sky-400/70 bg-slate-800/80"
                  : "border-slate-800 bg-slate-950/55 hover:border-slate-700 hover:bg-slate-800/50"
                }`}
            >
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                  <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-300">
                    {MODEL_LABELS[item.model_name] || item.model_name}
                  </span>
                  <span>
                    {item.source_name} · {item.duration_sec}s · {item.created_at}
                  </span>
                </div>
                <p className="line-clamp-2 text-sm leading-relaxed text-slate-100">
                  {item.transcript}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    try {
                      await navigator.clipboard.writeText(item.transcript);
                      showToast("မှတ်တမ်းစာသားကို Copy ကူးပြီးပါပြီ");
                    } catch {
                      showToast("Copy ကူးမရပါ", true);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-xs font-semibold text-slate-300 transition hover:bg-slate-700/60 hover:text-white"
                >
                  <FiCopy className="h-3 w-3" />
                  Copy
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteMutation.mutate(item.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-xs font-semibold text-slate-400 transition hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <FiTrash2 className="h-3 w-3" />
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
