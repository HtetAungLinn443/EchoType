import { FiCheck, FiClock, FiLoader, FiAlertCircle, FiMinus } from "react-icons/fi";
import { useT } from "../i18n";
import { useAppStore, type QueueStatus } from "../store/useAppStore";

const STATUS_STYLE: Record<QueueStatus, { cls: string; key: "statusQueued" | "statusRunning" | "statusDone" | "statusEmpty" | "statusError" }> = {
  queued: { cls: "text-slate-300 bg-slate-800/80", key: "statusQueued" },
  running: { cls: "text-sky-200 bg-sky-500/20", key: "statusRunning" },
  done: { cls: "text-emerald-200 bg-emerald-500/20", key: "statusDone" },
  empty: { cls: "text-amber-200 bg-amber-500/20", key: "statusEmpty" },
  error: { cls: "text-rose-200 bg-rose-500/20", key: "statusError" },
};

function StatusIcon({ status }: { status: QueueStatus }) {
  const cls = "h-3.5 w-3.5";
  if (status === "running") return <FiLoader className={`${cls} animate-spin`} />;
  if (status === "done") return <FiCheck className={cls} />;
  if (status === "error") return <FiAlertCircle className={cls} />;
  if (status === "empty") return <FiMinus className={cls} />;
  return <FiClock className={cls} />;
}

export function QueuePanel() {
  const t = useT();
  const queue = useAppStore((s) => s.queue);
  const running = useAppStore((s) => s.queueRunning);
  const clearFinished = useAppStore((s) => s.clearFinishedQueue);

  if (queue.length === 0) return null;

  const done = queue.filter((item) => item.status === "done").length;

  return (
    <section
      aria-labelledby="queue-title"
      className="flex flex-col gap-3 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id="queue-title" className="text-sm font-bold text-slate-50">
            {t("queueTitle")}
          </h2>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
            {done}/{queue.length}
          </span>
          {running && <FiLoader className="h-3.5 w-3.5 animate-spin text-sky-300" aria-hidden="true" />}
        </div>
        <button
          type="button"
          onClick={clearFinished}
          className="rounded-lg border border-slate-700/80 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
        >
          {t("queueClear")}
        </button>
      </div>

      <ul className="custom-scroll flex max-h-56 flex-col gap-2 overflow-y-auto pr-1">
        {queue.map((item) => {
          const style = STATUS_STYLE[item.status];
          return (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/55 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-slate-100" title={item.name}>
                  {item.name}
                </p>
                {item.status === "done" && item.text && (
                  <p className="truncate text-xs text-slate-400">{item.text}</p>
                )}
                {item.status === "error" && item.error && (
                  <p className="truncate text-xs text-rose-300">{item.error}</p>
                )}
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${style.cls}`}
              >
                <StatusIcon status={item.status} />
                {t(style.key)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
