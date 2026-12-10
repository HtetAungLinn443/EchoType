import { useEffect, useState } from "react";
import { FiAlertCircle, FiCheck } from "react-icons/fi";
import { translate } from "./i18n";
import type { OverlayState, UiLang } from "./types/electron";

const BAR_WEIGHTS = [0.42, 0.72, 0.96, 1, 0.92, 0.68, 0.4];

function formatShortcutLabel(acc?: string, lang: UiLang = "my"): string {
  if (!acc) return translate(lang, "shortcutLabel");
  return acc.replace(/CommandOrControl/g, "Ctrl").replace(/\+/g, " + ");
}

export function OverlayApp() {
  const [state, setState] = useState<OverlayState>({
    visible: true,
    phase: "recording",
    timer: "00:00",
    text: "",
    level: 0.14,
  });

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const unsub = window.rajApp.onOverlayState((next) => {
      if (next && next.visible) {
        setState(next);
      }
    });
    return unsub;
  }, []);

  const lang: UiLang = state.lang === "en" ? "en" : "my";
  const tr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) =>
    translate(lang, key, vars);

  const phase = state.phase || "recording";
  const level = Math.max(0.08, Math.min(1, Number(state.level) || 0.12));

  const pillBorder =
    phase === "recording"
      ? "border-rose-500/65 shadow-[0_14px_36px_rgba(0,0,0,0.55),0_0_22px_rgba(244,63,94,0.22)]"
      : phase === "transcribing"
        ? "border-sky-400/65 shadow-[0_14px_36px_rgba(0,0,0,0.55),0_0_22px_rgba(56,189,248,0.22)]"
        : phase === "done"
          ? "border-emerald-500/65 shadow-[0_14px_36px_rgba(0,0,0,0.55),0_0_22px_rgba(34,197,94,0.2)]"
          : "border-amber-500/65 shadow-[0_14px_36px_rgba(0,0,0,0.55)]";

  const indicatorBg =
    phase === "recording"
      ? "bg-rose-500/15"
      : phase === "transcribing"
        ? "bg-sky-400/15"
        : phase === "done"
          ? "bg-emerald-500/20"
          : "bg-amber-500/20";

  const title =
    phase === "recording"
      ? tr("overlayRecording")
      : phase === "transcribing"
        ? tr("overlayTranscribing")
        : phase === "done"
          ? tr("overlayDone")
          : tr("overlayError");

  const subtitle =
    phase === "recording"
      ? state.text || tr("overlayStopHint", { s: formatShortcutLabel(state.shortcut, lang) })
      : phase === "transcribing"
        ? state.text || tr("overlayWait")
        : phase === "done"
          ? state.text || tr("overlayDoneHint")
          : state.text || tr("overlayErrorHint");

  const hasText = Boolean(state.text) || phase === "done";

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-2.5 select-none">
      <div
        className={`flex min-h-[68px] w-full items-center gap-3.5 rounded-[20px] border bg-slate-950/92 px-4 py-3 text-slate-50 backdrop-blur-xl transition-all duration-200 ${pillBorder}`}
      >
        <div
          className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${indicatorBg}`}
        >
          {phase === "recording" && (
            <>
              <span className="animate-voice-sonar pointer-events-none absolute -inset-0.5 rounded-2xl border border-rose-400/60" />
              <span className="animate-voice-sonar-delay pointer-events-none absolute -inset-0.5 rounded-2xl border border-rose-400/45" />
              <div className="relative z-10 flex h-6 items-center gap-[2.5px]">
                {BAR_WEIGHTS.map((w, idx) => {
                  const jitter = 0.8 + ((idx * 13) % 5) * 0.09;
                  const h = Math.max(5, Math.min(24, Math.round(5 + level * 19 * w * jitter)));
                  return (
                    <span
                      key={idx}
                      style={{ height: `${h}px` }}
                      className="w-[3px] rounded-full bg-gradient-to-b from-rose-300 to-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.55)] transition-all duration-75"
                    />
                  );
                })}
              </div>
            </>
          )}

          {phase === "transcribing" && (
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-sky-400/25 border-t-sky-400" />
          )}

          {phase === "done" && <FiCheck className="h-5 w-5 text-emerald-400" />}
          {phase === "error" && <FiAlertCircle className="h-5 w-5 text-amber-400" />}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-50">
              {phase === "recording" && (
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
              )}
              <span>{title}</span>
            </div>
            {phase === "recording" && (
              <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-xs font-bold text-rose-300">
                {state.timer || "00:00"}
              </span>
            )}
          </div>
          <div className={`truncate text-xs ${hasText ? "text-slate-200" : "text-slate-400"}`}>{subtitle}</div>
        </div>
      </div>
    </div>
  );
}
