import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FiDownload, FiFolder, FiPlus, FiRefreshCw, FiTrash2, FiX } from "react-icons/fi";
import { useT, type StringKey } from "../i18n";
import { useAppStore } from "../store/useAppStore";
import type { ModelInfo, Profile, ProfileLanguage, UiLang } from "../types/electron";
import { formatShortcutParts, keyEventToAccelerator } from "../utils/shortcut";

const MODEL_OPTIONS = [
  { value: "myanmar_asr", label: "freococo/myanmar_asr" },
  { value: "raj_0_6b", label: "Raj-0.6B (GGUF)" },
  { value: "whisper_small", label: "Whisper Small" },
  { value: "whisper_medium", label: "Whisper Medium" },
  { value: "whisper_large_v3_turbo", label: "Whisper Large-v3 Turbo" },
];

const inputClass =
  "rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-400";

function newProfileId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

function validateProfiles(list: Profile[], mainShortcut: string): StringKey | null {
  if (list.some((p) => !p.name.trim() || !p.shortcut.trim())) return "profileRequired";
  const shortcuts = list.map((p) => p.shortcut);
  if (new Set(shortcuts).size !== shortcuts.length) return "profileDuplicate";
  if (list.some((p) => p.shortcut === mainShortcut)) return "profileMainConflict";
  return null;
}

export function SettingsDialog() {
  const open = useAppStore((s) => s.settingsOpen);
  if (!open) return null;
  return <SettingsBody />;
}

function SettingsBody() {
  const t = useT();
  const queryClient = useQueryClient();
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const uiLanguage = useAppStore((s) => s.uiLanguage);
  const commandsEnabled = useAppStore((s) => s.commandsEnabled);
  const retentionDays = useAppStore((s) => s.retentionDays);
  const folderWatchPath = useAppStore((s) => s.folderWatchPath);
  const storedProfiles = useAppStore((s) => s.profiles);
  const shortcut = useAppStore((s) => s.shortcut);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const updateStatus = useAppStore((s) => s.updateStatus);
  const setUiLanguage = useAppStore((s) => s.setUiLanguage);
  const setCommandsEnabled = useAppStore((s) => s.setCommandsEnabled);
  const setRetentionDays = useAppStore((s) => s.setRetentionDays);
  const setFolderWatchPath = useAppStore((s) => s.setFolderWatchPath);
  const setProfiles = useAppStore((s) => s.setProfiles);
  const showToast = useAppStore((s) => s.showToast);

  const [draft, setDraft] = useState<Profile[]>(storedProfiles);
  const [capturingId, setCapturingId] = useState<string | null>(null);

  const { data: models = [], isFetching: modelsLoading } = useQuery<ModelInfo[]>({
    queryKey: ["models"],
    queryFn: () => window.rajApp.listModels(),
  });

  const refreshModels = () => void queryClient.invalidateQueries({ queryKey: ["models"] });

  const saveSetting = useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => window.rajApp.setSetting(key, value),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["settings"] }),
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const saveProfilesMutation = useMutation({
    mutationFn: (list: Profile[]) => window.rajApp.setSetting("profiles", list),
    onSuccess: (res, list) => {
      setProfiles(list);
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (res.failedProfiles && res.failedProfiles.length > 0) {
        showToast(t("profilesFailed", { n: res.failedProfiles.length }), true);
      } else {
        showToast(t("profilesSaved"));
      }
    },
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const deleteModelMutation = useMutation({
    mutationFn: (id: string) => window.rajApp.deleteModel(id),
    onSuccess: () => {
      showToast(t("modelDeleted"));
      refreshModels();
    },
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const redownloadMutation = useMutation({
    mutationFn: (id: string) => window.rajApp.redownloadModel(id),
    onSuccess: (res) => {
      if (res.message) showToast(res.message);
      refreshModels();
    },
    onError: (err) => showToast(err instanceof Error ? err.message : t("transcribeFailed"), true),
  });

  const checkUpdatesMutation = useMutation({
    mutationFn: () => window.rajApp.checkForUpdates(),
    onSuccess: (res) => {
      if (!res.ok) useAppStore.getState().setUpdateStatus({ status: "error", message: t("updateDev") });
    },
    onError: () => useAppStore.getState().setUpdateStatus({ status: "error", message: t("updateDev") }),
  });

  const installUpdateMutation = useMutation({
    mutationFn: () => window.rajApp.installUpdate(),
  });

  // Capture a new key combination for the profile row being edited.
  useEffect(() => {
    if (!capturingId) return;
    const finish = () => {
      setCapturingId(null);
      void window.rajApp.setShortcut(useAppStore.getState().shortcut);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        finish();
        return;
      }
      const accelerator = keyEventToAccelerator(event);
      if (!accelerator) return;
      setDraft((prev) => prev.map((p) => (p.id === capturingId ? { ...p, shortcut: accelerator } : p)));
      finish();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [capturingId]);

  const beginCapture = async (id: string) => {
    await window.rajApp.pauseShortcut();
    setCapturingId(id);
  };

  const updateDraft = (id: string, patch: Partial<Profile>) => {
    setDraft((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addProfile = () => {
    const usedShortcuts = new Set(draft.map((p) => p.shortcut));
    const free = [1, 2, 3, 4, 5, 6, 7, 8, 9]
      .map((n) => `CommandOrControl+Alt+${n}`)
      .find((candidate) => !usedShortcuts.has(candidate) && candidate !== shortcut) ?? "";
    setDraft((prev) => [
      ...prev,
      {
        id: newProfileId(),
        name: `Profile ${prev.length + 1}`,
        shortcut: free,
        model: selectedModel || "myanmar_asr",
        language: "auto",
      },
    ]);
  };

  const removeDraft = (id: string) => {
    setDraft((prev) => prev.filter((p) => p.id !== id));
  };

  const saveProfiles = () => {
    const errorKey = validateProfiles(draft, shortcut);
    if (errorKey) {
      showToast(t(errorKey), true);
      return;
    }
    saveProfilesMutation.mutate(draft);
  };

  const applyLanguage = (lang: UiLang) => {
    setUiLanguage(lang);
    saveSetting.mutate({ key: "ui_language", value: lang });
  };

  const toggleCommands = () => {
    const next = !commandsEnabled;
    setCommandsEnabled(next);
    saveSetting.mutate({ key: "commands_enabled", value: next });
  };

  const changeRetention = (days: string) => {
    setRetentionDays(days);
    saveSetting.mutate({ key: "retention_days", value: days });
  };

  const pickFolder = async () => {
    const folder = await window.rajApp.pickFolder();
    if (!folder) return;
    setFolderWatchPath(folder);
    saveSetting.mutate({ key: "folder_watch_path", value: folder });
  };

  const clearFolder = () => {
    setFolderWatchPath("");
    saveSetting.mutate({ key: "folder_watch_path", value: "" });
  };

  const sectionTitle = "text-[11px] font-bold tracking-widest text-sky-400";
  const rowClass = "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 px-3.5 py-3";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("settingsTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="custom-scroll flex max-h-[88vh] w-full max-w-3xl flex-col gap-5 overflow-y-auto rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-50">{t("settingsTitle")}</h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t("close")}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <FiX className="h-4 w-4" />
          </button>
        </div>

        {/* General */}
        <section className="flex flex-col gap-2.5">
          <span className={sectionTitle}>{t("sectionGeneral").toUpperCase()}</span>

          <div className={rowClass}>
            <strong className="text-sm font-semibold text-slate-100">{t("uiLanguage")}</strong>
            <div className="inline-flex overflow-hidden rounded-xl border border-slate-700">
              {(["my", "en"] as UiLang[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => applyLanguage(lang)}
                  className={`px-3.5 py-1.5 text-xs font-semibold transition ${
                    uiLanguage === lang ? "bg-sky-500/25 text-sky-100" : "text-slate-400 hover:bg-slate-800"
                  }`}
                >
                  {lang === "my" ? "မြန်မာ" : "English"}
                </button>
              ))}
            </div>
          </div>

          <div className={rowClass}>
            <div className="flex min-w-0 flex-col">
              <strong className="text-sm font-semibold text-slate-100">{t("commandsLabel")}</strong>
              <span className="text-xs text-slate-400">{t("commandsDesc")}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={commandsEnabled}
              onClick={toggleCommands}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                commandsEnabled ? "bg-sky-400" : "bg-slate-700"
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                  commandsEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          <div className={rowClass}>
            <strong className="text-sm font-semibold text-slate-100">{t("retentionLabel")}</strong>
            <select
              aria-label={t("retentionLabel")}
              value={retentionDays}
              onChange={(e) => changeRetention(e.target.value)}
              className={inputClass}
            >
              <option value="0">{t("retentionOff")}</option>
              {["7", "30", "90"].map((days) => (
                <option key={days} value={days}>
                  {t("retentionDays", { n: days })}
                </option>
              ))}
            </select>
          </div>

          <div className={rowClass}>
            <div className="flex min-w-0 flex-1 flex-col">
              <strong className="text-sm font-semibold text-slate-100">{t("folderWatchLabel")}</strong>
              <span className="text-xs text-slate-400">{t("folderWatchDesc")}</span>
              {folderWatchPath && (
                <span className="mt-1 truncate font-mono text-[11px] text-sky-300">{folderWatchPath}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void pickFolder()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
              >
                <FiFolder className="h-3.5 w-3.5" />
                {t("chooseFolder")}
              </button>
              {folderWatchPath && (
                <button
                  type="button"
                  onClick={clearFolder}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                >
                  {t("clearFolder")}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Profiles */}
        <section className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className={sectionTitle}>{t("sectionProfiles").toUpperCase()}</span>
              <p className="text-xs text-slate-400">{t("profilesDesc")}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addProfile}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25"
              >
                <FiPlus className="h-3.5 w-3.5" />
                {t("addProfile")}
              </button>
              <button
                type="button"
                onClick={saveProfiles}
                disabled={saveProfilesMutation.isPending}
                className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:brightness-105 disabled:opacity-40"
              >
                {t("saveProfiles")}
              </button>
            </div>
          </div>

          {draft.length === 0 && <p className="text-xs text-slate-500">—</p>}

          {draft.map((profile) => {
            const capturing = capturingId === profile.id;
            return (
              <div
                key={profile.id}
                className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-800 bg-slate-950/50 p-3 md:grid-cols-[1.2fr_1.2fr_1.3fr_1fr_auto] md:items-center"
              >
                <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                  {t("profileName")}
                  <input
                    value={profile.name}
                    onChange={(e) => updateDraft(profile.id, { name: e.target.value })}
                    className={inputClass}
                  />
                </label>

                <div className="flex flex-col gap-1 text-[11px] text-slate-400">
                  {t("profileShortcut")}
                  <button
                    type="button"
                    onClick={() => void beginCapture(profile.id)}
                    className={`flex min-h-[30px] flex-wrap items-center gap-1 rounded-lg border px-2 py-1 text-left ${
                      capturing ? "border-amber-400/60 bg-amber-500/10" : "border-slate-700 bg-slate-950/80"
                    }`}
                  >
                    {capturing ? (
                      <span className="text-xs font-semibold text-amber-200">{t("pressKeys")}</span>
                    ) : profile.shortcut ? (
                      formatShortcutParts(profile.shortcut).map((key) => (
                        <kbd
                          key={key}
                          className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-100"
                        >
                          {key}
                        </kbd>
                      ))
                    ) : (
                      <span className="text-xs text-slate-500">{t("setShortcut")}</span>
                    )}
                  </button>
                </div>

                <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                  {t("profileModel")}
                  <select
                    value={profile.model}
                    onChange={(e) => updateDraft(profile.id, { model: e.target.value })}
                    className={inputClass}
                  >
                    {MODEL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                  {t("profileLanguage")}
                  <select
                    value={profile.language}
                    onChange={(e) => updateDraft(profile.id, { language: e.target.value as ProfileLanguage })}
                    className={inputClass}
                  >
                    <option value="auto">{t("langAuto")}</option>
                    <option value="my">{t("langMy")}</option>
                    <option value="en">{t("langEn")}</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => removeDraft(profile.id)}
                  aria-label={t("deleteProfile")}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-400 transition hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-200"
                >
                  <FiTrash2 className="h-3.5 w-3.5" />
                  <span className="md:hidden">{t("deleteProfile")}</span>
                </button>
              </div>
            );
          })}
        </section>

        {/* Model manager */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className={sectionTitle}>{t("sectionModels").toUpperCase()}</span>
            <button
              type="button"
              onClick={refreshModels}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
            >
              <FiRefreshCw className={`h-3 w-3 ${modelsLoading ? "animate-spin" : ""}`} />
              {t("refresh")}
            </button>
          </div>

          {models.map((model) => (
            <div key={model.id} className={rowClass}>
              <div className="flex min-w-0 flex-col">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-semibold text-slate-100">{model.label}</strong>
                  {model.active && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      {t("inUse")}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400">
                  {model.installed ? `${t("installed")} · ${formatBytes(model.sizeBytes)}` : t("notInstalled")}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!model.installed || model.active || deleteModelMutation.isPending}
                  onClick={() => {
                    if (window.confirm(t("confirmDeleteModel"))) deleteModelMutation.mutate(model.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-rose-500/50 hover:bg-rose-500/15 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FiTrash2 className="h-3 w-3" />
                  {t("deleteModel")}
                </button>
                <button
                  type="button"
                  disabled={model.active || redownloadMutation.isPending}
                  onClick={() => redownloadMutation.mutate(model.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/10 px-2.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FiDownload className="h-3 w-3" />
                  {t("redownload")}
                </button>
              </div>
            </div>
          ))}
        </section>

        {/* Updates */}
        <section className="flex flex-col gap-2.5">
          <span className={sectionTitle}>{t("sectionUpdates").toUpperCase()}</span>
          <div className={rowClass}>
            <div className="min-w-0 text-xs text-slate-300">
              {updateStatus?.status === "latest" && t("updateLatest")}
              {updateStatus?.status === "available" && t("updateAvailable", { v: updateStatus.version ?? "" })}
              {updateStatus?.status === "downloaded" && t("updateReady", { v: updateStatus.version ?? "" })}
              {updateStatus?.status === "error" && (updateStatus.message || t("updateDev"))}
              {!updateStatus && t("updateDev")}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => checkUpdatesMutation.mutate()}
                disabled={checkUpdatesMutation.isPending}
                className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
              >
                {t("checkUpdates")}
              </button>
              {updateStatus?.status === "downloaded" && (
                <button
                  type="button"
                  onClick={() => installUpdateMutation.mutate()}
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:brightness-105"
                >
                  {t("installUpdate")}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
