import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FiCopy, FiFolder, FiSearch, FiTag, FiTrash2, FiX } from "react-icons/fi";
import { useT } from "../i18n";
import { useAppStore } from "../store/useAppStore";
import type { HistoryEntry } from "../types/electron";

const MODEL_LABELS: Record<string, string> = {
  myanmar_asr: "myanmar_asr",
  raj_0_6b: "Raj-0.6B",
  whisper_small: "Whisper Small",
  whisper_medium: "Whisper Medium",
  whisper_large_v3_turbo: "Whisper Turbo",
};

const filterSelectClass =
  "rounded-xl border border-slate-700/80 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-400";

function parseTags(tags: string | null): string[] {
  return tags ? tags.split(",").filter(Boolean) : [];
}

export function HistoryPanel() {
  const t = useT();
  const queryClient = useQueryClient();
  const search = useAppStore((s) => s.historySearch);
  const folder = useAppStore((s) => s.historyFolder);
  const tag = useAppStore((s) => s.historyTag);
  const activeHistoryId = useAppStore((s) => s.activeHistoryId);
  const setSearch = useAppStore((s) => s.setHistorySearch);
  const setFolder = useAppStore((s) => s.setHistoryFolder);
  const setTag = useAppStore((s) => s.setHistoryTag);
  const setActiveHistoryId = useAppStore((s) => s.setActiveHistoryId);
  const setTranscript = useAppStore((s) => s.setTranscript);
  const setTranscriptState = useAppStore((s) => s.setTranscriptState);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const setLastSegments = useAppStore((s) => s.setLastSegments);
  const showToast = useAppStore((s) => s.showToast);

  const { data: entries = [] } = useQuery({
    queryKey: ["history", search, folder, tag],
    queryFn: () => window.rajApp.historyList({ limit: 50, search, folder, tag }),
  });

  const { data: folders = [] } = useQuery({
    queryKey: ["history-folders"],
    queryFn: () => window.rajApp.historyFolders(),
  });

  const { data: tags = [] } = useQuery({
    queryKey: ["history-tags"],
    queryFn: () => window.rajApp.historyTags(),
  });

  const refreshHistory = () => {
    void queryClient.invalidateQueries({ queryKey: ["history"] });
    void queryClient.invalidateQueries({ queryKey: ["history-folders"] });
    void queryClient.invalidateQueries({ queryKey: ["history-tags"] });
  };

  const deleteMutation = useMutation({
    mutationFn: (id: number) => window.rajApp.historyDelete(id),
    onSuccess: (_data, id) => {
      if (activeHistoryId === id) setActiveHistoryId(null);
      refreshHistory();
    },
  });

  const clearAllMutation = useMutation({
    mutationFn: () => window.rajApp.historyClear(),
    onSuccess: () => {
      setActiveHistoryId(null);
      showToast(t("clearedAll"));
      refreshHistory();
    },
  });

  const folderMutation = useMutation({
    mutationFn: ({ id, value }: { id: number; value: string }) => window.rajApp.historySetFolder(id, value),
    onSuccess: refreshHistory,
  });

  const tagMutation = useMutation({
    mutationFn: ({ id, name, remove }: { id: number; name: string; remove: boolean }) =>
      remove ? window.rajApp.historyRemoveTag(id, name) : window.rajApp.historyAddTag(id, name),
    onSuccess: refreshHistory,
  });

  const openEntry = (item: HistoryEntry) => {
    setActiveHistoryId(item.id);
    setTranscript(item.transcript);
    setLastSegments([]);
    setTranscriptState(`HISTORY #${item.id} · ${item.duration_sec}s`);
    setFeedback(t("openedHistory"));
  };

  const hasFilter = Boolean(search.trim() || folder || tag);

  return (
    <section
      aria-labelledby="history-title"
      className="flex flex-col gap-4 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-sky-400">{t("historySection")}</span>
          <h2 id="history-title" className="mt-1 text-lg font-bold text-slate-50">
            {t("historyTitle")}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-1.5 text-slate-400 focus-within:border-sky-400/70">
            <FiSearch className="h-3.5 w-3.5" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              className="w-40 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
            />
          </div>
          <select
            aria-label={t("allFolders")}
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            className={filterSelectClass}
          >
            <option value="">{t("allFolders")}</option>
            {folders.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label={t("allTags")}
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            className={filterSelectClass}
          >
            <option value="">{t("allTags")}</option>
            {tags.map((name) => (
              <option key={name} value={name}>
                #{name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={entries.length === 0 || clearAllMutation.isPending || hasFilter}
            onClick={() => clearAllMutation.mutate()}
            className="rounded-xl border border-slate-700/80 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("clearAll")}
          </button>
        </div>
      </div>

      <div className="custom-scroll flex max-h-96 flex-col gap-2.5 overflow-y-auto pr-1">
        {entries.length === 0 ? (
          <p className="py-2 text-sm text-slate-400">{hasFilter ? t("emptySearch") : t("emptyHistory")}</p>
        ) : (
          entries.map((item) => {
            const itemTags = parseTags(item.tags);
            return (
              <div
                key={item.id}
                onClick={() => openEntry(item)}
                className={`flex cursor-pointer items-start justify-between gap-3 rounded-2xl border p-3.5 transition ${
                  item.id === activeHistoryId
                    ? "border-sky-400/70 bg-slate-800/80"
                    : "border-slate-800 bg-slate-950/55 hover:border-slate-700 hover:bg-slate-800/50"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-300">
                      {MODEL_LABELS[item.model_name] || item.model_name}
                    </span>
                    {item.folder && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 font-semibold text-indigo-300">
                        <FiFolder className="h-3 w-3" />
                        {item.folder}
                      </span>
                    )}
                    <span>
                      {item.source_name} · {item.duration_sec}s · {item.created_at}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-sm leading-relaxed text-slate-100">{item.transcript}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {itemTags.map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200"
                      >
                        #{name}
                        <button
                          type="button"
                          aria-label={`Remove tag ${name}`}
                          onClick={() => tagMutation.mutate({ id: item.id, name, remove: true })}
                          className="text-emerald-300/70 hover:text-emerald-100"
                        >
                          <FiX className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    <form
                      className="inline-flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const input = e.currentTarget.elements.namedItem("tag") as HTMLInputElement;
                        const value = input.value.trim();
                        if (value) tagMutation.mutate({ id: item.id, name: value, remove: false });
                        input.value = "";
                      }}
                    >
                      <FiTag className="h-3 w-3 text-slate-500" />
                      <input
                        name="tag"
                        placeholder={t("tagPlaceholder")}
                        aria-label={t("tagPlaceholder")}
                        className="w-24 rounded-md border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 text-[11px] text-slate-200 outline-none focus:border-sky-400/60"
                      />
                    </form>
                    <input
                      key={`folder-${item.id}-${item.folder}`}
                      defaultValue={item.folder}
                      placeholder={t("folderPlaceholder")}
                      aria-label={t("folderPlaceholder")}
                      onBlur={(e) => {
                        const value = e.target.value.trim();
                        if (value !== item.folder) folderMutation.mutate({ id: item.id, value });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                      className="w-32 rounded-md border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 text-[11px] text-slate-200 outline-none focus:border-sky-400/60"
                    />
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      try {
                        await navigator.clipboard.writeText(item.transcript);
                        showToast(t("copiedItem"));
                      } catch {
                        showToast(t("copyFailed"), true);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1 text-xs font-semibold text-slate-300 transition hover:bg-slate-700/60 hover:text-white"
                  >
                    <FiCopy className="h-3 w-3" />
                    {t("copyBtn")}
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
                    {t("deleteBtn")}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
