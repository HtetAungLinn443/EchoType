import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FiArrowRight, FiMic, FiRefreshCw, FiSquare, FiUploadCloud } from "react-icons/fi";
import { translate, useT } from "../i18n";
import { enqueueFiles, getActiveLanguage, runTranscription } from "../services/transcription";
import { useAppStore } from "../store/useAppStore";
import type { VoiceCommand } from "../types/electron";
import {
  MAX_AUDIO_BYTES,
  TARGET_SAMPLE_RATE,
  encodeWav16kMono,
  formatDuration,
  mergePcmChunks,
  playTone,
} from "../utils/audio";
import { removeLastSentence } from "../utils/text";
import { ShortcutCard } from "./ShortcutCard";

const WAVE_WEIGHTS = [0.35, 0.58, 0.82, 0.96, 1, 0.92, 1, 0.94, 0.78, 0.54, 0.35];
const MIC_LABEL = "Microphone recording";

export function RecordPanel() {
  const t = useT();
  const tr = (key: Parameters<typeof translate>[1], vars?: Parameters<typeof translate>[2]) =>
    translate(useAppStore.getState().uiLanguage, key, vars);

  const queryClient = useQueryClient();
  const [dragOver, setDragOver] = useState(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);

  const modelStatus = useAppStore((s) => s.modelStatus);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const selectedMicId = useAppStore((s) => s.selectedMicId);
  const realtimeLive = useAppStore((s) => s.realtimeLive);
  const recording = useAppStore((s) => s.recording);
  const busy = useAppStore((s) => s.busy);
  const recordTimer = useAppStore((s) => s.recordTimer);
  const audioLevel = useAppStore((s) => s.audioLevel);
  const selectedAudio = useAppStore((s) => s.selectedAudio);
  const feedback = useAppStore((s) => s.feedback);
  const profiles = useAppStore((s) => s.profiles);
  const activeProfileId = useAppStore((s) => s.activeProfileId);

  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const setSelectedMicId = useAppStore((s) => s.setSelectedMicId);
  const setRealtimeLive = useAppStore((s) => s.setRealtimeLive);
  const setRecording = useAppStore((s) => s.setRecording);
  const setBusy = useAppStore((s) => s.setBusy);
  const setRecordTimer = useAppStore((s) => s.setRecordTimer);
  const setAudioLevel = useAppStore((s) => s.setAudioLevel);
  const setSelectedAudio = useAppStore((s) => s.setSelectedAudio);
  const setTranscript = useAppStore((s) => s.setTranscript);
  const setTranscriptState = useAppStore((s) => s.setTranscriptState);
  const setActiveHistoryId = useAppStore((s) => s.setActiveHistoryId);
  const setFeedback = useAppStore((s) => s.setFeedback);
  const setActiveProfileId = useAppStore((s) => s.setActiveProfileId);
  const setLastSegments = useAppStore((s) => s.setLastSegments);
  const setLastDurationSec = useAppStore((s) => s.setLastDurationSec);
  const showToast = useAppStore((s) => s.showToast);

  const pendingGlobalPasteRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const overlayTickRef = useRef<number | null>(null);
  const overlayHideRef = useRef<number | null>(null);
  const recordingStartRef = useRef(0);
  const liveAudioCtxRef = useRef<AudioContext | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveGainRef = useRef<GainNode | null>(null);
  const liveAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveInFlightRef = useRef(false);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const latestLiveTextRef = useRef("");

  const pushOverlay = (state: Parameters<typeof window.rajApp.updateOverlay>[0]) => {
    if (overlayHideRef.current) window.clearTimeout(overlayHideRef.current);
    void window.rajApp.updateOverlay({ ...state, lang: useAppStore.getState().uiLanguage });
  };

  const hideOverlaySoon = (delayMs = 1500) => {
    if (overlayHideRef.current) window.clearTimeout(overlayHideRef.current);
    overlayHideRef.current = window.setTimeout(() => {
      void window.rajApp.updateOverlay({ visible: false });
    }, delayMs);
  };

  const readMicLevel = () => {
    const analyser = liveAnalyserRef.current;
    if (!analyser) return 0.14;
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      const norm = (data[i] - 128) / 128;
      sum += norm * norm;
    }
    const rms = Math.sqrt(sum / data.length);
    return Math.min(1, Math.max(0.08, rms * 4.5));
  };

  const stopLiveCapture = () => {
    if (liveTimerRef.current) {
      window.clearInterval(liveTimerRef.current);
      liveTimerRef.current = null;
    }
    if (overlayTickRef.current) {
      window.clearInterval(overlayTickRef.current);
      overlayTickRef.current = null;
    }
    if (liveProcessorRef.current) {
      liveProcessorRef.current.disconnect();
      liveProcessorRef.current.onaudioprocess = null;
      liveProcessorRef.current = null;
    }
    if (liveGainRef.current) {
      liveGainRef.current.disconnect();
      liveGainRef.current = null;
    }
    liveAnalyserRef.current = null;
    if (liveAudioCtxRef.current) {
      void liveAudioCtxRef.current.close();
      liveAudioCtxRef.current = null;
    }
    pcmChunksRef.current = [];
  };

  const selectFile = (file: File, label: string) => {
    if (file.size > MAX_AUDIO_BYTES) {
      setSelectedAudio(null);
      setFeedback(tr("fileTooBig"), true);
      return;
    }
    setSelectedAudio({ file, label });
    setFeedback("");
  };

  /** One file uses the single-file flow; several files go to the batch queue. */
  const acceptFiles = (files: File[], label: string) => {
    if (files.length === 0) return;
    if (files.length === 1) {
      selectFile(files[0], label);
      return;
    }
    const valid = files.filter((file) => file.size <= MAX_AUDIO_BYTES);
    const skipped = files.length - valid.length;
    setSelectedAudio(null);
    if (valid.length > 0) enqueueFiles(valid);
    const message = [
      valid.length > 0 ? tr("queueAdded", { n: valid.length }) : "",
      skipped > 0 ? tr("queueSkipped", { n: skipped }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
    setFeedback(message, valid.length === 0);
  };

  const runLiveTranscribePass = async () => {
    const state = useAppStore.getState();
    if (!state.recording || !state.realtimeLive || !state.modelStatus.ready || liveInFlightRef.current) {
      return;
    }
    const samples = mergePcmChunks(pcmChunksRef.current, TARGET_SAMPLE_RATE * 30);
    if (samples.length < TARGET_SAMPLE_RATE * 0.6) return;

    liveInFlightRef.current = true;
    try {
      const wavBlob = encodeWav16kMono(samples, TARGET_SAMPLE_RATE);
      const wavBuffer = await wavBlob.arrayBuffer();
      const data = await window.rajApp.transcribe({
        wavBuffer,
        sourceName: "live-mic",
        sourceType: "mic",
        durationSec: Number((samples.length / TARGET_SAMPLE_RATE).toFixed(2)),
        saveHistory: false,
        language: getActiveLanguage(),
      });
      if (useAppStore.getState().recording && data.text) {
        latestLiveTextRef.current = data.text;
        setTranscript(data.text);
        setTranscriptState("LIVE TRANSCRIBING…");
      }
    } catch {
      // Ignore transient live pass errors.
    } finally {
      liveInFlightRef.current = false;
    }
  };

  /** Applies a spoken command. Paste mode acts on the focused app; panel mode acts on the transcript. */
  const applyVoiceCommand = async (command: VoiceCommand, pasteMode: boolean) => {
    if (command === "newline") {
      if (pasteMode) {
        await window.rajApp.pasteText("\n");
      } else {
        setTranscript(`${useAppStore.getState().transcript}\n`);
      }
    } else if (command === "delete_last_sentence") {
      if (!pasteMode) {
        setTranscript(removeLastSentence(useAppStore.getState().transcript));
      }
    } else if (command === "copy") {
      if (!pasteMode) {
        try {
          await navigator.clipboard.writeText(useAppStore.getState().transcript);
          showToast(tr("copied"));
        } catch {
          showToast(tr("copyFailed"), true);
        }
      }
    }
  };

  const handleTranscribe = async (overrideAudio?: { file: File; label: string }) => {
    const audio = overrideAudio || useAppStore.getState().selectedAudio;
    const state = useAppStore.getState();
    if (!audio || !state.modelStatus.ready || state.busy) return;

    setBusy(true);
    setTranscriptState("TRANSCRIBING…");
    setFeedback(tr("transcribing"));

    const fromMic = audio.label === MIC_LABEL;
    const pasteMode = pendingGlobalPasteRef.current;
    if (fromMic || pasteMode) {
      pushOverlay({
        visible: true,
        phase: "transcribing",
        text: latestLiveTextRef.current || tr("pleaseWait"),
      });
    }

    try {
      const data = await runTranscription(audio.file, {
        sourceType: fromMic ? "mic" : "file",
        language: getActiveLanguage(),
      });

      setLastSegments(data.segments);
      setLastDurationSec(data.durationSec);
      const durationSec = data.durationSec;

      if (data.command) {
        await applyVoiceCommand(data.command, pasteMode);
      }

      if (data.text) {
        setActiveHistoryId(data.entry?.id ?? null);
        setTranscript(data.text);

        if (pasteMode) {
          pendingGlobalPasteRef.current = false;
          const result = await window.rajApp.pasteText(data.text);
          if (!result.ok && result.reason === "password") {
            playTone(330, 120);
            setTranscriptState(`BLOCKED · ${durationSec}s · SAVED`);
            setFeedback(tr("passwordBlocked"), true);
            pushOverlay({ visible: true, phase: "error", text: tr("passwordBlocked") });
            hideOverlaySoon(2600);
          } else {
            playTone(880, 90);
            setTranscriptState(`PASTED · ${durationSec}s · SAVED TO SQLITE`);
            setFeedback(tr("pastedDone"));
            pushOverlay({ visible: true, phase: "done", text: data.text });
            hideOverlaySoon(1400);
          }
        } else {
          setTranscriptState(`COMPLETE · ${durationSec}s · SAVED TO SQLITE`);
          setFeedback(tr("savedHistory"));
          if (fromMic) {
            pushOverlay({ visible: true, phase: "done", text: data.text });
            hideOverlaySoon(1400);
          }
        }
        void queryClient.invalidateQueries({ queryKey: ["history"] });
      } else if (data.command) {
        pendingGlobalPasteRef.current = false;
        setTranscriptState(`COMMAND · ${data.command.toUpperCase()}`);
        setFeedback(tr("commandDone"));
        if (fromMic || pasteMode) {
          pushOverlay({ visible: true, phase: "done", text: tr("commandDone") });
          hideOverlaySoon(1000);
        }
      } else {
        if (pasteMode) {
          pendingGlobalPasteRef.current = false;
          playTone(330, 120);
        }
        setTranscriptState("NO SPEECH DETECTED");
        setFeedback(tr("noSpeech"), true);
        if (fromMic) {
          pushOverlay({ visible: true, phase: "error", text: tr("noSpeech") });
          hideOverlaySoon(1800);
        }
      }
    } catch (err) {
      pendingGlobalPasteRef.current = false;
      setTranscriptState("ERROR");
      const msg = err instanceof Error ? err.message : tr("transcribeFailed");
      setFeedback(msg, true);
      if (fromMic || pasteMode) {
        pushOverlay({ visible: true, phase: "error", text: msg });
        hideOverlaySoon(2000);
      }
    } finally {
      setBusy(false);
    }
  };

  const loadMicDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      setMicDevices(inputs);
    } catch {
      // Ignore device enumeration errors.
    }
  }, []);

  useEffect(() => {
    void loadMicDevices();
    navigator.mediaDevices?.addEventListener("devicechange", loadMicDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", loadMicDevices);
    };
  }, [loadMicDevices]);

  const startRecording = async () => {
    const state = useAppStore.getState();
    if (state.recording || state.busy) return;
    try {
      const micId = state.selectedMicId;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: micId && micId !== "default" ? { deviceId: { exact: micId } } : true,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      void loadMicDevices();
      mediaStreamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) =>
        MediaRecorder.isTypeSupported(t)
      );
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      pcmChunksRef.current = [];
      latestLiveTextRef.current = "";

      const audioCtx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
      liveAudioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      liveAnalyserRef.current = analyser;

      if (useAppStore.getState().realtimeLive) {
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        const gain = audioCtx.createGain();
        gain.gain.value = 0;
        processor.onaudioprocess = (event) => {
          if (!useAppStore.getState().recording) return;
          pcmChunksRef.current.push(new Float32Array(event.inputBuffer.getChannelData(0)));
        };
        source.connect(processor);
        processor.connect(gain);
        gain.connect(audioCtx.destination);
        liveProcessorRef.current = processor;
        liveGainRef.current = gain;
        liveTimerRef.current = window.setInterval(() => {
          void runLiveTranscribePass();
        }, 1800);
      }

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      });

      recorder.addEventListener(
        "stop",
        () => {
          if (timerIntervalRef.current) window.clearInterval(timerIntervalRef.current);
          stopLiveCapture();
          mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
          setRecording(false);
          void window.rajApp.setRecordingState(false);
          setAudioLevel(0.12);

          const rawBlob = new Blob(audioChunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          const recordedFile = new File([rawBlob], "microphone-recording.webm", {
            type: rawBlob.type,
          });
          const nextAudio = { file: recordedFile, label: MIC_LABEL };
          selectFile(recordedFile, nextAudio.label);

          if (useAppStore.getState().modelStatus.ready) {
            void handleTranscribe(nextAudio);
          } else {
            pushOverlay({ visible: false });
            setFeedback(tr("recordedNotReady"));
          }
        },
        { once: true }
      );

      recorder.start();
      setRecording(true);
      void window.rajApp.setRecordingState(true);
      recordingStartRef.current = Date.now();
      setRecordTimer("00:00");
      setFeedback("");

      timerIntervalRef.current = window.setInterval(() => {
        setRecordTimer(formatDuration(Date.now() - recordingStartRef.current));
      }, 250);

      pushOverlay({ visible: true, phase: "recording", timer: "00:00", text: "", level: 0.15 });

      overlayTickRef.current = window.setInterval(() => {
        if (!useAppStore.getState().recording) return;
        const level = readMicLevel();
        setAudioLevel(level);
        pushOverlay({
          visible: true,
          phase: "recording",
          timer: formatDuration(Date.now() - recordingStartRef.current),
          text: latestLiveTextRef.current,
          level,
        });
      }, 65);
    } catch {
      pushOverlay({ visible: false });
      setFeedback(tr("micDenied"), true);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  };

  const onProfileChange = async (profileId: string) => {
    setActiveProfileId(profileId || null);
    const profile = useAppStore.getState().profiles.find((p) => p.id === profileId);
    if (profile && profile.model && profile.model !== useAppStore.getState().selectedModel) {
      setSelectedModel(profile.model);
      setFeedback("");
      await window.rajApp.switchModel(profile.model);
    }
  };

  useEffect(() => {
    const unsub = window.rajApp.onDictationToggle((payload) => {
      if (payload?.profileId) {
        useAppStore.getState().setActiveProfileId(payload.profileId);
      }
      const state = useAppStore.getState();
      if (!state.modelStatus.ready || state.busy) {
        playTone(300, 120);
        return;
      }
      if (!state.recording) {
        pendingGlobalPasteRef.current = true;
        playTone(660, 80);
        void startRecording();
      } else {
        playTone(520, 80);
        stopRecording();
      }
    });
    return unsub;
  }, []);

  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-slate-800/80 bg-slate-900/80 p-5 shadow-xl backdrop-blur-md">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold tracking-widest text-sky-400">{t("voiceSection")}</span>
          <h2 className="mt-1 text-lg font-bold text-slate-50">{t("voiceTitle")}</h2>
        </div>
        <span className="rounded-full border border-slate-700/70 bg-slate-800/70 px-3 py-1 text-[11px] font-medium text-slate-300">
          {t("offlineBadge")}
        </span>
      </div>

      {/* Profile Select */}
      {profiles.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="profile-select" className="text-xs font-semibold text-slate-400">
            {t("profile")}
          </label>
          <select
            id="profile-select"
            value={activeProfileId ?? ""}
            disabled={recording}
            onChange={(e) => void onProfileChange(e.target.value)}
            className="w-full cursor-pointer rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition focus:border-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <option value="">{t("profileGlobal")}</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name} · {profile.shortcut.replace(/CommandOrControl/g, "Ctrl")}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Model Select */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="model-select" className="text-xs font-semibold text-slate-400">
          {t("asrModel")}
        </label>
        <select
          id="model-select"
          value={selectedModel}
          onChange={async (e) => {
            const next = e.target.value;
            setSelectedModel(next);
            setFeedback("");
            await window.rajApp.switchModel(next);
          }}
          className="w-full cursor-pointer rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition focus:border-sky-400"
        >
          <option value="myanmar_asr">freococo/myanmar_asr (မြန်မာသီးသန့် · မြန် · ~95 MB)</option>
          <option value="raj_0_6b">aungzaythant/Raj-0.6B (မြန်မာ + English · GGUF)</option>
          <option value="whisper_small">Whisper Small (English + Myanmar · မြန် · ~480 MB)</option>
          <option value="whisper_medium">Whisper Medium (Multilingual · တိကျ · ~1.5 GB)</option>
          <option value="whisper_large_v3_turbo">
            Whisper Large-v3 Turbo (Best Multilingual · ~1.6 GB)
          </option>
        </select>
      </div>

      {/* Microphone Select */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="mic-select" className="text-xs font-semibold text-slate-400">
            {t("microphone")}
          </label>
          <button
            type="button"
            onClick={() => void loadMicDevices()}
            title={t("refresh")}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <FiRefreshCw className="h-3 w-3" />
            {t("refresh")}
          </button>
        </div>
        <select
          id="mic-select"
          value={selectedMicId}
          disabled={recording}
          onChange={(e) => setSelectedMicId(e.target.value)}
          className="w-full cursor-pointer rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition focus:border-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <option value="default">{t("systemMic")}</option>
          {micDevices
            .filter((d) => d.deviceId && d.deviceId !== "default")
            .map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Microphone ${index + 1}`}
              </option>
            ))}
        </select>
      </div>

      {/* Realtime Live Toggle */}
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 select-none">
        <div className="flex flex-col">
          <strong className="text-sm font-semibold text-slate-100">{t("realtimeTitle")}</strong>
          <span className="text-xs text-slate-400">{t("realtimeDesc")}</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={realtimeLive}
          onClick={() => setRealtimeLive(!realtimeLive)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            realtimeLive ? "bg-sky-400" : "bg-slate-700"
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
              realtimeLive ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </button>
      </label>

      <ShortcutCard />

      {/* Record Zone */}
      <div
        className={`flex flex-col items-center gap-2 rounded-2xl border px-4 py-5 text-center transition-all ${
          recording
            ? "border-rose-500/70 bg-rose-500/10 ring-2 ring-rose-500/20"
            : "border-slate-800 bg-slate-950/50"
        }`}
      >
        <div className="flex min-h-[68px] items-center justify-center">
          {!recording ? (
            <button
              type="button"
              onClick={() => void startRecording()}
              aria-label={t("recordIdle")}
              className="grid h-16 w-16 place-items-center rounded-full border border-rose-500/45 bg-gradient-to-br from-rose-500/25 to-rose-600/10 text-rose-400 transition hover:scale-105 hover:bg-rose-500/30 hover:shadow-[0_0_24px_rgba(244,63,94,0.35)]"
            >
              <FiMic className="h-6 w-6" />
            </button>
          ) : (
            <div className="flex items-center gap-4" aria-hidden="true">
              <div className="relative flex h-12 w-12 items-center justify-center">
                <span className="animate-voice-sonar absolute inset-0 rounded-full border-2 border-rose-400/70" />
                <span className="animate-voice-sonar-delay absolute inset-0 rounded-full border-2 border-rose-400/50" />
                <div
                  style={{ transform: `scale(${1 + audioLevel * 0.16})` }}
                  className="relative z-10 grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-rose-500 to-pink-500 text-white shadow-[0_0_20px_rgba(244,63,94,0.6)] transition-transform duration-75"
                >
                  <FiMic className="h-5 w-5" />
                </div>
              </div>
              <div className="flex h-12 items-center gap-1">
                {WAVE_WEIGHTS.map((w, idx) => {
                  const jitter = 0.8 + ((idx * 17) % 5) * 0.08;
                  const h = Math.max(8, Math.min(46, Math.round(8 + audioLevel * 38 * w * jitter)));
                  return (
                    <span
                      key={idx}
                      style={{ height: `${h}px` }}
                      className="w-1.5 rounded-full bg-gradient-to-t from-rose-500 via-pink-400 to-sky-300 shadow-[0_0_8px_rgba(244,63,94,0.45)] transition-all duration-75"
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <p className="text-sm font-bold text-slate-100">
          {recording ? t("recordingNow") : t("recordIdle")}
        </p>
        <p className="text-xs text-slate-400">{recording ? t("recordingHint") : t("recordIdleHint")}</p>

        {recording && (
          <div className="mt-1 flex items-center gap-3.5">
            <span className="font-mono text-xl font-bold text-rose-300">{recordTimer}</span>
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-400"
            >
              <FiSquare className="h-3.5 w-3.5 fill-current" />
              {t("stopRecording")}
            </button>
          </div>
        )}
      </div>

      {/* Divider */}
      <div className="flex items-center gap-3 text-xs text-slate-500">
        <span className="h-px flex-1 bg-slate-800" />
        <span>{t("orPickFile")}</span>
        <span className="h-px flex-1 bg-slate-800" />
      </div>

      {/* File Upload Dropzone (single or multiple files) */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          acceptFiles(Array.from(e.dataTransfer.files ?? []), "Dropped file");
        }}
        className={`flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed p-3.5 transition ${
          dragOver
            ? "border-sky-400 bg-sky-500/10"
            : "border-slate-700/80 bg-slate-950/40 hover:border-sky-400/60 hover:bg-sky-500/5"
        }`}
      >
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-700/80 bg-slate-900 text-sky-400">
          <FiUploadCloud className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold text-slate-100">
            {selectedAudio ? selectedAudio.file.name : t("dropIdle")}
          </strong>
          <small className="text-xs text-slate-400">
            {selectedAudio
              ? `${selectedAudio.label} · ${(selectedAudio.file.size / (1024 * 1024)).toFixed(2)} MB`
              : t("dropHint")}
          </small>
        </div>
        <span className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200">
          {t("chooseFile")}
        </span>
        <input
          type="file"
          multiple
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm"
          className="hidden"
          onChange={(e) => {
            acceptFiles(Array.from(e.target.files ?? []), "Audio file");
            e.target.value = "";
          }}
        />
      </label>

      {/* Transcribe Button */}
      <button
        type="button"
        disabled={!selectedAudio || !modelStatus.ready || busy || recording}
        onClick={() => void handleTranscribe()}
        className="mt-auto inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-sky-400 px-4 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span>{busy ? t("transcribing") : t("transcribe")}</span>
        <FiArrowRight className="h-4 w-4" />
      </button>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.isError
              ? "border-rose-500/40 bg-rose-500/15 text-rose-100"
              : "border-sky-400/35 bg-sky-500/15 text-sky-100"
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}
