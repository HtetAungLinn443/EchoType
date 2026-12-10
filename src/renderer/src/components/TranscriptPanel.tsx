import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FiArrowRight, FiCheck, FiCopy, FiDownload, FiTrash2 } from "react-icons/fi";
import { useT } from "../i18n";
import { useAppStore } from "../store/useAppStore";
import type { UiLang } from "../types/electron";
import { buildExport, downloadBlob, type ExportFormat } from "../utils/export";

const EXPORT_OPTIONS: { value: ExportFormat; label: string }[] = [
  { value: "txt", label: ".txt" },
  { value: "md", label: ".md (Markdown)" },
  { value: "docx", label: ".docx (Word)" },
  { value: "srt", label: ".srt (Subtitles)" },
  { value: "vtt", label: ".vtt (WebVTT)" },
];

const LANG_OPTIONS: { value: UiLang; label: string }[] = [
  { value: "my", label: "မြန်မာ (my)" },
  { value: "en", label: "English (en)" },
];

const selectClass =
  "rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-400";

export function TranscriptPanel() {
  const t = useT();
  const queryClient = useQueryClient();
  const transcript = useAppStore((s) => s.transcript);
  const transcriptState = useAppStore((s) => s.transcriptState);
  const activeHistoryId = useAppStore((s) => s.activeHistoryId);
  const lastSegments = useAppStore((s) => s.lastSegments);
  const lastDurationSec = useAppStore((s) => s.lastDurationSec);
  const translateSource = useAppStore((s) => s.translateSource);
  const translateTarget = useAppStore((s) => s.translateTarget);
  const translation = useAppStore((s) => s.translation);
  const setTranscript = useAppStore((s) => s.setTranscript);
  const setTranscriptState = useAppStore((s) => s.setTranscriptState);
  const setActiveHistoryId = useAppStore((s) => s.setActiveHistoryId);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const setTranslateSource = useAppStore((s) => s.setTranslateSource);
  const setTranslateTarget = useAppStore((s) => s.setTranslateTarget);
  const setTranslation = useAppStore((s) => s.setTranslation);
  const showToast = useAppStore((s) => s.showToast);

  const saveEditMutation = useMutation({
    mutationFn: async () => {
      if (activeHistoryId === null) return null;
      return window.rajApp.historyUpdate(activeHistoryId, transcript);
    },
    onSuccess: () => {
      showToast(t("savedEdit"));
      void queryClient.invalidateQueries({ queryKey: ["history"] });
    },
  });

  const translateMutation = useMutation({
    mutationFn: (payload: { text: string; source: UiLang; target: UiLang }) =>
      window.rajApp.translate(payload),
    onSuccess: (result) => setTranslation(result.text),
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const exportMutation = useMutation({
    mutationFn: async (format: ExportFormat) => {
      const blob = await buildExport(format, {
        text: transcript,
        title: "EchoType Transcript",
        segments: lastSegments,
        durationSec: lastDurationSec,
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadBlob(blob, `echotype-${stamp}.${format}`);
      return format;
    },
    onSuccess: (format) => showToast(t("exported", { format: format.toUpperCase() })),
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const hasText = Boolean(transcript.trim());

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(transcript);
      showToast(t("copied"));
    } catch {
      showToast(t("copyFailed"), true);
    }
  };

  const handleClear = () => {
    setActiveHistoryId(null);
    setTranscript("");
    setTranscriptState("READY");
    setFeedback("");
    setTranslation("");
  };

  const handleTranslate = () => {
    if (!hasText) {
      showToast(t("nothingToTranslate"), true);
      return;
    }
    if (translateSource === translateTarget) {
      showToast(t("sameLang"), true);
      return;
    }
    translateMutation.mutate({ text: transcript, source: translateSource, target: translateTarget });
  };

  const handleCopyTranslation = async () => {
    try {
      await navigator.clipboard.writeText(translation);
      showToast(t("copied"));
    } catch {
      showToast(t("copyFailed"), true);
    }
  };

  return (
    <section
      aria-labelledby="transcript-title"
      className="flex flex-col gap-4 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-sky-400">{t("transcriptSection")}</span>
          <h2 id="transcript-title" className="mt-1 text-lg font-bold text-slate-50">
            {t("transcriptTitle")}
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
              {t("saveEdit")}
            </button>
          )}
          <button
            type="button"
            disabled={!hasText}
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiTrash2 className="h-3.5 w-3.5" />
            {t("clear")}
          </button>
          <button
            type="button"
            disabled={!hasText}
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiCopy className="h-3.5 w-3.5" />
            {t("copy")}
          </button>
          <div className="relative inline-flex items-center">
            <FiDownload className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-sky-300" />
            <select
              aria-label={t("exportLabel")}
              disabled={!hasText || exportMutation.isPending}
              value=""
              onChange={(e) => {
                const format = e.target.value as ExportFormat;
                if (format) exportMutation.mutate(format);
              }}
              className="cursor-pointer appearance-none rounded-xl border border-sky-400/40 bg-sky-500/15 py-1.5 pr-3 pl-8 text-xs font-semibold text-sky-300 outline-none transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <option value="" disabled>
                {t("exportLabel")}
              </option>
              {EXPORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value} className="bg-slate-900 text-slate-100">
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <textarea
        lang="my"
        spellCheck={false}
        value={transcript}
        onChange={(e) => setTranscript(e.target.value)}
        placeholder={t("placeholderText")}
        className="min-h-[300px] flex-1 resize-none rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-[1.05rem] leading-8 text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-400/70"
      />

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span className="font-bold tracking-wide text-sky-400">{transcriptState}</span>
        <span>{t("charCount", { n: transcript.length.toLocaleString() })}</span>
      </div>

      {/* Translation (NLLB-200) */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-800 bg-slate-950/50 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-xs font-bold text-slate-200">{t("translateTitle")}</strong>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
              {t("from")}
              <select
                aria-label={t("from")}
                value={translateSource}
                onChange={(e) => setTranslateSource(e.target.value as UiLang)}
                className={selectClass}
              >
                {LANG_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
              {t("to")}
              <select
                aria-label={t("to")}
                value={translateTarget}
                onChange={(e) => setTranslateTarget(e.target.value as UiLang)}
                className={selectClass}
              >
                {LANG_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={handleTranslate}
              disabled={!hasText || translateMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {translateMutation.isPending ? t("translating") : t("translateBtn")}
              <FiArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <textarea
          readOnly
          value={translation}
          placeholder={t("translationPlaceholder")}
          lang={translateTarget}
          className="min-h-[96px] resize-none rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-sm leading-7 text-slate-100 outline-none placeholder:text-slate-500"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">{t("translateHint")}</span>
          <button
            type="button"
            disabled={!translation}
            onClick={() => void handleCopyTranslation()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-xs font-semibold text-slate-300 transition hover:bg-slate-700/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FiCopy className="h-3 w-3" />
            {t("copyTranslation")}
          </button>
        </div>
      </div>
    </section>
  );
}
