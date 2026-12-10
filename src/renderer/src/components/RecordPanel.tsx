import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FiArrowRight, FiMic, FiSquare, FiUploadCloud } from "react-icons/fi";
import { useAppStore } from "../store/useAppStore";
import {
  MAX_AUDIO_BYTES,
  TARGET_SAMPLE_RATE,
  convertTo16kWavBuffer,
  encodeWav16kMono,
  formatDuration,
  mergePcmChunks,
  playTone,
} from "../utils/audio";
import { ShortcutCard } from "./ShortcutCard";

const WAVE_WEIGHTS = [0.45, 0.78, 1, 0.92, 1, 0.75, 0.45];

export function RecordPanel() {
  const queryClient = useQueryClient();
  const [dragOver, setDragOver] = useState(false);

  const modelStatus = useAppStore((s) => s.modelStatus);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const realtimeLive = useAppStore((s) => s.realtimeLive);
  const recording = useAppStore((s) => s.recording);
  const busy = useAppStore((s) => s.busy);
  const recordTimer = useAppStore((s) => s.recordTimer);
  const audioLevel = useAppStore((s) => s.audioLevel);
  const selectedAudio = useAppStore((s) => s.selectedAudio);
  const feedback = useAppStore((s) => s.feedback);

  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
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
    void window.rajApp.updateOverlay(state);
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
      setFeedback("အသံဖိုင်အရွယ်အစား 25 MB ထက်မကျော်ရပါ။", true);
      return;
    }
    setSelectedAudio({ file, label });
    setFeedback("");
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

  const handleTranscribe = async (overrideAudio?: { file: File; label: string }) => {
    const audio = overrideAudio || useAppStore.getState().selectedAudio;
    const state = useAppStore.getState();
    if (!audio || !state.modelStatus.ready || state.busy) return;

    setBusy(true);
    setTranscriptState("TRANSCRIBING…");
    setFeedback("အသံကို စာသားပြောင်းနေပါတယ်…");

    const fromMic = audio.label === "Microphone recording";
    if (fromMic || pendingGlobalPasteRef.current) {
      pushOverlay({
        visible: true,
        phase: "transcribing",
        text: latestLiveTextRef.current || "ခဏစောင့်ပေးပါ…",
      });
    }

    try {
      const { wavBuffer, durationSec } = await convertTo16kWavBuffer(audio.file);
      const data = await window.rajApp.transcribe({
        wavBuffer,
        sourceName: audio.file.name,
        sourceType: fromMic ? "mic" : "file",
        durationSec,
      });

      setActiveHistoryId(data.entry?.id ?? null);
      setTranscript(data.text || "");

      if (data.text) {
        if (pendingGlobalPasteRef.current) {
          pendingGlobalPasteRef.current = false;
          await window.rajApp.pasteText(data.text);
          playTone(880, 90);
          setTranscriptState(`PASTED · ${durationSec}s · SAVED TO SQLITE`);
          setFeedback("ပြီးပါပြီ။ Cursor ချထားသော Input Box ထဲသို့ စာသားထည့်ပြီး SQLite ထဲ သိမ်းပြီးပါပြီ။");
          pushOverlay({ visible: true, phase: "done", text: data.text });
          hideOverlaySoon(1400);
        } else {
          setTranscriptState(`COMPLETE · ${durationSec}s · SAVED TO SQLITE`);
          setFeedback("ပြီးပါပြီ။ SQLite မှတ်တမ်းထဲ သိမ်းပြီးပါပြီ။");
          if (fromMic) {
            pushOverlay({ visible: true, phase: "done", text: data.text });
            hideOverlaySoon(1400);
          }
        }
        void queryClient.invalidateQueries({ queryKey: ["history"] });
      } else {
        if (pendingGlobalPasteRef.current) {
          pendingGlobalPasteRef.current = false;
          playTone(330, 120);
        }
        setTranscriptState("NO SPEECH DETECTED");
        setFeedback("စကားသံမတွေ့ပါ။ အသံပိုရှင်းတဲ့ဖိုင်နဲ့ ထပ်စမ်းပါ။", true);
        if (fromMic) {
          pushOverlay({ visible: true, phase: "error", text: "စကားသံမတွေ့ပါ။ ထပ်မံပြောကြည့်ပါ" });
          hideOverlaySoon(1800);
        }
      }
    } catch (err) {
      pendingGlobalPasteRef.current = false;
      setTranscriptState("ERROR");
      const msg = err instanceof Error ? err.message : "စာသားပြောင်းခြင်း မအောင်မြင်ပါ။";
      setFeedback(msg, true);
      if (fromMic) {
        pushOverlay({ visible: true, phase: "error", text: msg });
        hideOverlaySoon(2000);
      }
    } finally {
      setBusy(false);
    }
  };

  const startRecording = async () => {
    const state = useAppStore.getState();
    if (state.recording || state.busy) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
          setAudioLevel(0.12);

          const rawBlob = new Blob(audioChunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          const recordedFile = new File([rawBlob], "microphone-recording.webm", {
            type: rawBlob.type,
          });
          const nextAudio = { file: recordedFile, label: "Microphone recording" };
          selectFile(recordedFile, nextAudio.label);

          if (useAppStore.getState().modelStatus.ready) {
            void handleTranscribe(nextAudio);
          } else {
            pushOverlay({ visible: false });
            setFeedback("အသံသွင်းပြီးပါပြီ။ Model အဆင်သင့်ဖြစ်တာနဲ့ စာသားပြောင်းရန် နှိပ်ပါ။");
          }
        },
        { once: true }
      );

      recorder.start();
      setRecording(true);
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
      }, 110);
    } catch {
      pushOverlay({ visible: false });
      setFeedback("မိုက်ခရိုဖုန်း အသုံးပြုခွင့်မရပါ။ Permission စစ်ဆေးပါ။", true);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
  };

  useEffect(() => {
    const unsub = window.rajApp.onDictationToggle(() => {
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
          <span className="text-[11px] font-bold tracking-widest text-sky-400">
            01 · VOICE &amp; AUDIO
          </span>
          <h2 className="mt-1 text-lg font-bold text-slate-50">အသံထည့်သွင်းပါ</h2>
        </div>
        <span className="rounded-full border border-slate-700/70 bg-slate-800/70 px-3 py-1 text-[11px] font-medium text-slate-300">
          16 kHz · Offline
        </span>
      </div>

      {/* Model Select */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="model-select" className="text-xs font-semibold text-slate-400">
          ASR Model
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

      {/* Realtime Live Toggle */}
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 select-none">
        <div className="flex flex-col">
          <strong className="text-sm font-semibold text-slate-100">Realtime Live</strong>
          <span className="text-xs text-slate-400">ပြောနေစဉ် တိုက်ရိုက် စာသားပြောင်းမည်</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={realtimeLive}
          onClick={() => setRealtimeLive(!realtimeLive)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${realtimeLive ? "bg-sky-400" : "bg-slate-700"
            }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform ${realtimeLive ? "translate-x-5" : "translate-x-0"
              }`}
          />
        </button>
      </label>

      <ShortcutCard />

      {/* Record Zone */}
      <div
        className={`flex flex-col items-center gap-2 rounded-2xl border px-4 py-5 text-center transition-all ${recording
            ? "border-rose-500/70 bg-rose-500/10 ring-2 ring-rose-500/20"
            : "border-slate-800 bg-slate-950/50"
          }`}
      >
        <div className="flex min-h-[68px] items-center justify-center">
          {!recording ? (
            <button
              type="button"
              onClick={() => void startRecording()}
              aria-label="အသံသွင်းရန်"
              className="grid h-16 w-16 place-items-center rounded-full border border-rose-500/45 bg-gradient-to-br from-rose-500/25 to-rose-600/10 text-rose-400 transition hover:scale-105 hover:bg-rose-500/30 hover:shadow-[0_0_24px_rgba(244,63,94,0.35)]"
            >
              <FiMic className="h-6 w-6" />
            </button>
          ) : (
            <div className="flex h-12 items-center gap-1.5" aria-hidden="true">
              {WAVE_WEIGHTS.map((w, idx) => {
                const h = Math.max(8, Math.min(46, Math.round(10 + audioLevel * 36 * w)));
                return (
                  <span
                    key={idx}
                    style={{ height: `${h}px` }}
                    className="w-1.5 rounded-full bg-gradient-to-b from-rose-400 to-rose-500 transition-all duration-75"
                  />
                );
              })}
            </div>
          )}
        </div>

        <p className="text-sm font-bold text-slate-100">
          {recording ? "အသံသွင်းနေပါတယ်" : "အသံသွင်းရန် နှိပ်ပါ"}
        </p>
        <p className="text-xs text-slate-400">
          {recording ? "ပြောပြီးလျှင် ရပ်တန့်ရန် နှိပ်ပါ" : "မြန်မာဘာသာဖြင့် ပြောပြီး ပြီးလျှင် ရပ်ပါ"}
        </p>

        {recording && (
          <div className="mt-1 flex items-center gap-3.5">
            <span className="font-mono text-xl font-bold text-rose-300">{recordTimer}</span>
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-400"
            >
              <FiSquare className="h-3.5 w-3.5 fill-current" />
              ရပ်တန့်ရန်
            </button>
          </div>
        )}
      </div>

      {/* Divider */}
      <div className="flex items-center gap-3 text-xs text-slate-500">
        <span className="h-px flex-1 bg-slate-800" />
        <span>သို့မဟုတ် အသံဖိုင်ရွေးပါ</span>
        <span className="h-px flex-1 bg-slate-800" />
      </div>

      {/* File Upload Dropzone */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) selectFile(file, "Dropped file");
        }}
        className={`flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed p-3.5 transition ${dragOver
            ? "border-sky-400 bg-sky-500/10"
            : "border-slate-700/80 bg-slate-950/40 hover:border-sky-400/60 hover:bg-sky-500/5"
          }`}
      >
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-700/80 bg-slate-900 text-sky-400">
          <FiUploadCloud className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold text-slate-100">
            {selectedAudio ? selectedAudio.file.name : "အသံဖိုင်ရွေးပါ (သို့) ဆွဲထည့်ပါ"}
          </strong>
          <small className="text-xs text-slate-400">
            {selectedAudio
              ? `${selectedAudio.label} · ${(selectedAudio.file.size / (1024 * 1024)).toFixed(2)} MB`
              : "WAV, MP3, M4A, OGG, FLAC, WebM · 25 MB အထိ"}
          </small>
        </div>
        <span className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200">
          ဖိုင်ရွေးရန်
        </span>
        <input
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) selectFile(file, "Audio file");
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
        <span>{busy ? "စာသားပြောင်းနေပါတယ်…" : "စာသားပြောင်းရန်"}</span>
        <FiArrowRight className="h-4 w-4" />
      </button>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${feedback.isError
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
