import importlib.util
import io
import json
import re
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchaudio

HF_REPO_BASE = "https://huggingface.co/freococo/myanmar_asr/resolve/main"
REQUIRED_FILES = (
    "model.py",
    "model.safetensors",
    "vocab.json",
    "cmvn.json",
    "config.json",
)
TARGET_SAMPLE_RATE = 16000
MIN_AUDIO_SAMPLES = 8000  # 0.5 seconds at 16 kHz


def _download_file(url: str, dest: Path) -> None:
    """Download a model artifact atomically using a temporary file."""
    tmp_path = dest.with_suffix(dest.suffix + ".tmp")
    request = urllib.request.Request(url, headers={"User-Agent": "myanmar-asr-desktop/1.0"})
    with urllib.request.urlopen(request, timeout=120) as response, tmp_path.open("wb") as out_file:
        while True:
            chunk = response.read(1024 * 256)
            if not chunk:
                break
            out_file.write(chunk)
    tmp_path.replace(dest)


def ensure_model_files(model_dir: Path) -> Path:
    """Ensure all freococo/myanmar_asr model files exist locally."""
    model_dir.mkdir(parents=True, exist_ok=True)
    for filename in REQUIRED_FILES:
        target = model_dir / filename
        if not target.is_file() or target.stat().st_size == 0:
            _download_file(f"{HF_REPO_BASE}/{filename}", target)
    return model_dir


def _load_model_module(model_py_path: Path):
    spec = importlib.util.spec_from_file_location("freococo_myanmar_asr_model", model_py_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load model module from {model_py_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _decode_audio_bytes(audio_bytes: bytes, filename: str = "audio.wav") -> np.ndarray:
    """Decode audio bytes into a 16 kHz mono float32 numpy array."""
    try:
        wav, sr = sf.read(io.BytesIO(audio_bytes), dtype="float32", always_2d=True)
        mono = wav.mean(axis=1)
        tensor = torch.from_numpy(mono).unsqueeze(0)
        if sr != TARGET_SAMPLE_RATE:
            tensor = torchaudio.functional.resample(tensor, sr, TARGET_SAMPLE_RATE)
        return tensor.squeeze(0).numpy()
    except Exception:
        suffix = Path(filename or "audio.wav").suffix or ".wav"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=True) as tmp:
            tmp.write(audio_bytes)
            tmp.flush()
            wav_tensor, sr = torchaudio.load(tmp.name)
            if wav_tensor.shape[0] > 1:
                wav_tensor = wav_tensor.mean(dim=0, keepdim=True)
            if sr != TARGET_SAMPLE_RATE:
                wav_tensor = torchaudio.functional.resample(wav_tensor, sr, TARGET_SAMPLE_RATE)
            return wav_tensor.squeeze(0).numpy()


def _join_myanmar_spacing(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", text).strip()
    return re.sub(
        r"([\u1000-\u1049\u104C-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF])\s+(?=[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF])",
        r"\1",
        cleaned,
    )


class MyanmarASRService:
    """Local inference wrapper around freococo/myanmar_asr (CTC, no timestamps)."""

    def __init__(self, model_dir: Path, device: str | None = None) -> None:
        self.model_dir = ensure_model_files(model_dir)
        requested_device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.device = requested_device if (requested_device == "cpu" or torch.cuda.is_available()) else "cpu"

        with (self.model_dir / "vocab.json").open(encoding="utf-8") as f:
            token2id = json.load(f)
        self.id2token = {int(v): k for k, v in token2id.items()}

        with (self.model_dir / "cmvn.json").open(encoding="utf-8") as f:
            cmvn = json.load(f)
        self.cmvn_mean = torch.tensor(cmvn["mean"], dtype=torch.float32, device=self.device)
        self.cmvn_std = torch.tensor(cmvn["std"], dtype=torch.float32, device=self.device)

        model_mod = _load_model_module(self.model_dir / "model.py")
        self.blank_id = int(getattr(model_mod, "BLANK_ID", 0))
        self.model = model_mod.load_model(
            weights_path=str(self.model_dir / "model.safetensors"),
            vocab_size=len(token2id),
            device=self.device,
        )

        self.mel = torchaudio.transforms.MelSpectrogram(
            sample_rate=TARGET_SAMPLE_RATE,
            n_fft=400,
            win_length=400,
            hop_length=160,
            n_mels=80,
        ).to(self.device)

    @torch.inference_mode()
    def transcribe_bytes(
        self, audio_bytes: bytes, filename: str = "audio.wav", language: str | None = None
    ) -> tuple[str, float, list[dict]]:
        # language is accepted for interface parity; this model is Myanmar-only.
        wav = _decode_audio_bytes(audio_bytes, filename=filename)
        duration_sec = round(len(wav) / TARGET_SAMPLE_RATE, 2)
        if len(wav) < MIN_AUDIO_SAMPLES:
            return "", duration_sec, []

        wav_t = torch.from_numpy(wav).unsqueeze(0).to(self.device)
        mel = self.mel(wav_t)
        mel = torch.log(mel.clamp(min=1e-5))
        mel = (mel - self.cmvn_mean.unsqueeze(-1)) / (self.cmvn_std.unsqueeze(-1) + 1e-9)
        mel = mel.transpose(1, 2)

        with torch.amp.autocast(device_type=self.device, enabled=(self.device == "cuda")):
            logits, enc_lens = self.model(mel)
            best = torch.argmax(logits, dim=-1)

        ids = best[0, : int(enc_lens[0])].cpu().tolist()
        out_ids: list[int] = []
        prev = -1
        for token_id in ids:
            if token_id != prev and token_id != self.blank_id:
                out_ids.append(token_id)
            prev = token_id

        tokens = [self.id2token[i] for i in out_ids if i in self.id2token and self.id2token[i]]
        text = _join_myanmar_spacing(" ".join(tokens))
        return text, duration_sec, []


WHISPER_MODEL_MAP = {
    "whisper_small": "small",
    "whisper_medium": "medium",
    "whisper_large_v3_turbo": "large-v3-turbo",
}


class FasterWhisperASRService:
    """Local inference wrapper around faster-whisper (CTranslate2), with segment timestamps."""

    def __init__(self, model_id: str, cache_dir: Path, device: str | None = None) -> None:
        from faster_whisper import WhisperModel

        whisper_size = WHISPER_MODEL_MAP.get(model_id, "small")
        requested_device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.device = requested_device if (requested_device == "cpu" or torch.cuda.is_available()) else "cpu"
        compute_type = "float16" if self.device == "cuda" else "int8"

        cache_dir.mkdir(parents=True, exist_ok=True)
        self.model = WhisperModel(
            whisper_size,
            device=self.device,
            compute_type=compute_type,
            download_root=str(cache_dir),
        )

    def transcribe_bytes(
        self, audio_bytes: bytes, filename: str = "audio.wav", language: str | None = None
    ) -> tuple[str, float, list[dict]]:
        wav = _decode_audio_bytes(audio_bytes, filename=filename)
        duration_sec = round(len(wav) / TARGET_SAMPLE_RATE, 2)
        if len(wav) < MIN_AUDIO_SAMPLES:
            return "", duration_sec, []

        segments, _info = self.model.transcribe(
            wav,
            beam_size=5,
            vad_filter=True,
            language=language or None,
        )
        items: list[dict] = []
        for seg in segments:
            seg_text = seg.text.strip()
            if seg_text:
                items.append({"start": round(float(seg.start), 2), "end": round(float(seg.end), 2), "text": seg_text})
        text = " ".join(item["text"] for item in items).strip()
        return text, duration_sec, items
