import { useEffect } from "react";
import { FiCommand, FiRotateCcw } from "react-icons/fi";
import { useAppStore } from "../store/useAppStore";
import {
  DEFAULT_SHORTCUT,
  SHORTCUT_PRESETS,
  formatShortcutParts,
  keyEventToAccelerator,
} from "../utils/shortcut";

export function ShortcutCard() {
  const shortcut = useAppStore((s) => s.shortcut);
  const capturing = useAppStore((s) => s.capturingShortcut);
  const setShortcut = useAppStore((s) => s.setShortcut);
  const setCapturing = useAppStore((s) => s.setCapturingShortcut);
  const showToast = useAppStore((s) => s.showToast);

  const applyShortcut = async (accelerator: string) => {
    const res = await window.rajApp.setShortcut(accelerator);
    setShortcut(res.shortcut);
    if (res.ok) {
      showToast(`Shortcut ကို ${res.shortcut.replace(/CommandOrControl/g, "Ctrl")} သို့ သိမ်းပြီးပါပြီ`);
    } else {
      showToast("ရွေးထားသော Shortcut ကို တခြား App က သုံးနေပါတယ်", true);
    }
  };

  const toggleCapture = async () => {
    if (capturing) {
      setCapturing(false);
      const res = await window.rajApp.setShortcut(shortcut);
      setShortcut(res.shortcut);
      return;
    }
    setCapturing(true);
    await window.rajApp.pauseShortcut();
  };

  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === "Escape") {
        setCapturing(false);
        void window.rajApp.setShortcut(shortcut).then((res) => setShortcut(res.shortcut));
        return;
      }

      const acc = keyEventToAccelerator(event);
      if (!acc) return;

      setCapturing(false);
      void applyShortcut(acc);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturing, shortcut]);

  const parts = formatShortcutParts(shortcut);

  return (
    <div
      className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 transition-all ${capturing
          ? "border-sky-400 bg-sky-500/10 ring-2 ring-sky-400/25"
          : "border-sky-400/25 bg-gradient-to-br from-sky-500/10 to-indigo-500/5"
        }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-sky-300">
          <FiCommand className="h-4 w-4" />
          <span>Global Dictation Shortcut</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setCapturing(false);
            void applyShortcut(DEFAULT_SHORTCUT);
          }}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
        >
          <FiRotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      <button
        type="button"
        onClick={() => void toggleCapture()}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-left transition hover:border-sky-400/70"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {capturing ? (
            <kbd className="rounded-md border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-200">
              Press keys…
            </kbd>
          ) : (
            parts.map((key) => (
              <kbd
                key={key}
                className="rounded-md border border-slate-600/80 bg-slate-800 px-2.5 py-1 font-mono text-xs font-bold text-slate-100 shadow-sm"
              >
                {key}
              </kbd>
            ))
          )}
        </div>
        <span className={`text-xs font-semibold ${capturing ? "text-amber-300" : "text-sky-400"}`}>
          {capturing ? "Esc to cancel" : "Customize"}
        </span>
      </button>

      <div className="flex flex-wrap gap-1.5">
        {SHORTCUT_PRESETS.map((preset) => (
          <button
            key={preset.value}
            type="button"
            onClick={() => {
              setCapturing(false);
              void applyShortcut(preset.value);
            }}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${shortcut === preset.value
                ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                : "border-slate-700/70 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-200"
              }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-slate-400">
        မည်သည့် App / Browser Input Box ထဲမှာမဆို Cursor ချပြီး Shortcut နှိပ်ပါ → Floating Popup
        ပေါ်လာပြီး အသံသွင်းမည်။ ထပ်နှိပ်ပါ → စာသား တိုက်ရိုက်ဝင်သွားပါမည်။
      </p>
    </div>
  );
}
