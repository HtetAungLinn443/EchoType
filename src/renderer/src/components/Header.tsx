import { useAppStore } from "../store/useAppStore";

export function Header() {
  const modelStatus = useAppStore((s) => s.modelStatus);

  const dotClass =
    modelStatus.status === "ready"
      ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]"
      : modelStatus.status === "error"
        ? "bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.75)]"
        : "bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.75)] animate-pulse";

  const pillClass =
    modelStatus.status === "ready"
      ? "border-emerald-500/30 text-emerald-100"
      : modelStatus.status === "error"
        ? "border-rose-500/40 text-rose-100"
        : "border-slate-700/70 text-slate-300";

  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3.5">
        <div
          className="flex h-11 w-11 items-center justify-center gap-[3px] rounded-2xl bg-gradient-to-br from-sky-600 via-sky-400 to-indigo-400 shadow-lg shadow-sky-500/25"
          aria-hidden="true"
        >
          <span className="h-2.5 w-[3px] rounded-full bg-white" />
          <span className="h-5 w-[3px] rounded-full bg-white" />
          <span className="h-3.5 w-[3px] rounded-full bg-white" />
          <span className="h-5.5 w-[3px] rounded-full bg-white" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-50">EchoType</h1>
          <p className="text-xs text-slate-400">
            Offline Myanmar &amp; Multilingual Voice to Text · Floating Dictation
          </p>
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        className={`inline-flex items-center gap-2.5 rounded-full border bg-slate-900/80 px-4 py-2 text-xs font-medium backdrop-blur-md ${pillClass}`}
      >
        <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
        <span>{modelStatus.message}</span>
      </div>
    </header>
  );
}
