import { useEffect, useState } from "react";

export function SplashApp() {
  const [statusText, setStatusText] = useState("EchoType ကို စတင်နေပါတယ်…");

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    if (!window.rajApp?.onStatus) return;
    const unsub = window.rajApp.onStatus((state) => {
      if (state?.message) setStatusText(state.message);
    });
    return unsub;
  }, []);

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-3 select-none">
      <div className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden rounded-3xl border border-sky-400/25 bg-gradient-to-b from-slate-900/95 via-slate-950/95 to-slate-950 p-7 text-center shadow-[0_24px_60px_rgba(0,0,0,0.65)] backdrop-blur-xl">
        {/* Ambient Glow */}
        <div className="pointer-events-none absolute -top-14 left-1/2 h-36 w-52 -translate-x-1/2 rounded-full bg-sky-500/20 blur-3xl" />

        <div className="relative mt-2 flex flex-col items-center gap-4">
          <div className="relative flex h-16 w-16 items-center justify-center">
            <span className="animate-voice-sonar absolute inset-0 rounded-2xl border border-sky-400/50" />
            <div className="relative z-10 flex h-16 w-16 items-center justify-center gap-1 rounded-2xl bg-gradient-to-br from-sky-600 via-sky-400 to-indigo-400 shadow-lg shadow-sky-500/30">
              <span className="h-3.5 w-1 rounded-full bg-white" />
              <span className="h-7 w-1 rounded-full bg-white" />
              <span className="h-5 w-1 rounded-full bg-white" />
              <span className="h-8 w-1 rounded-full bg-white" />
            </div>
          </div>

          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-50">EchoType</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Offline Myanmar &amp; Multilingual Voice to Text
            </p>
          </div>
        </div>

        <div className="w-full space-y-2.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-sky-500 via-sky-300 to-indigo-400" />
          </div>
          <p className="truncate text-[11px] font-medium text-sky-300/90">{statusText}</p>
        </div>

        <p className="text-[10px] tracking-wide text-slate-500">
          Developed by <span className="font-semibold text-slate-400">Philo Tech</span>
        </p>
      </div>
    </div>
  );
}
