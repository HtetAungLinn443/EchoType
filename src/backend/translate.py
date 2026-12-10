import re
import threading
from pathlib import Path

import torch

NLLB_REPO = "facebook/nllb-200-distilled-600M"
LANG_CODES = {"my": "mya_Mymr", "en": "eng_Latn"}
MAX_CHUNK_CHARS = 400


def _split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[။.!?])\s+|\n+", text.strip())
    chunks: list[str] = []
    current = ""
    for part in parts:
        part = part.strip()
        if not part:
            continue
        if current and len(current) + len(part) + 1 > MAX_CHUNK_CHARS:
            chunks.append(current)
            current = part
        else:
            current = f"{current} {part}".strip()
    if current:
        chunks.append(current)
    return chunks


class NllbTranslator:
    """Offline Myanmar <-> English translation with NLLB-200 (distilled 600M)."""

    def __init__(self, cache_dir: Path, device: str | None = None) -> None:
        self.cache_dir = cache_dir
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.tokenizer = None
        self.model = None
        self._lock = threading.Lock()

    def _ensure_loaded(self) -> None:
        with self._lock:
            if self.model is not None:
                return
            from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

            self.cache_dir.mkdir(parents=True, exist_ok=True)
            tokenizer = AutoTokenizer.from_pretrained(NLLB_REPO, cache_dir=str(self.cache_dir))
            model = AutoModelForSeq2SeqLM.from_pretrained(NLLB_REPO, cache_dir=str(self.cache_dir))
            self.model = model.to(self.device).eval()
            self.tokenizer = tokenizer

    @torch.inference_mode()
    def translate(self, text: str, source: str, target: str) -> str:
        if source not in LANG_CODES or target not in LANG_CODES:
            raise ValueError("Unsupported language. Use 'my' or 'en'.")
        if source == target:
            return text
        self._ensure_loaded()

        self.tokenizer.src_lang = LANG_CODES[source]
        forced_bos = self.tokenizer.convert_tokens_to_ids(LANG_CODES[target])
        outputs: list[str] = []
        for chunk in _split_sentences(text):
            inputs = self.tokenizer(chunk, return_tensors="pt").to(self.device)
            generated = self.model.generate(
                **inputs,
                forced_bos_token_id=forced_bos,
                max_new_tokens=512,
                num_beams=4,
            )
            outputs.append(self.tokenizer.batch_decode(generated, skip_special_tokens=True)[0].strip())
        joiner = "\n" if target == "en" else " "
        return joiner.join(outputs)
