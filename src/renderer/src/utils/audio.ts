export const TARGET_SAMPLE_RATE = 16000;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export function playTone(frequency = 660, durationMs = 80): void {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
    osc.onended = () => void ctx.close();
  } catch {
    // Ignore audio feedback errors.
  }
}

export function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const mins = String(Math.floor(sec / 60)).padStart(2, "0");
  const secs = String(sec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

export function encodeWav16kMono(float32Samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + float32Samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + float32Samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, float32Samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < float32Samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export async function convertTo16kWavBuffer(
  blobOrFile: Blob
): Promise<{ wavBuffer: ArrayBuffer; durationSec: number }> {
  const arrayBuffer = await blobOrFile.arrayBuffer();
  const audioCtx = new AudioContext();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);
  await audioCtx.close();

  const durationSec = Number(decoded.duration.toFixed(2));
  const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE);
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  const wavBlob = encodeWav16kMono(rendered.getChannelData(0), TARGET_SAMPLE_RATE);
  return { wavBuffer: await wavBlob.arrayBuffer(), durationSec };
}

export function mergePcmChunks(chunks: Float32Array[], maxSamples?: number): Float32Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  if (total === 0) return new Float32Array(0);
  const startOffset = maxSamples && total > maxSamples ? total - maxSamples : 0;
  const out = new Float32Array(total - startOffset);
  let skipped = 0;
  let writePos = 0;
  for (const chunk of chunks) {
    if (skipped + chunk.length <= startOffset) {
      skipped += chunk.length;
      continue;
    }
    const localStart = Math.max(0, startOffset - skipped);
    const slice = localStart > 0 ? chunk.subarray(localStart) : chunk;
    out.set(slice, writePos);
    writePos += slice.length;
    skipped += chunk.length;
  }
  return out;
}
