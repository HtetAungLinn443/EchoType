import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from src.backend.translate import NllbTranslator

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_NLLB_DIR = PROJECT_ROOT / "models" / "nllb"
MAX_TEXT_CHARS = 8000

NLLB_MODEL_DIR = Path(os.getenv("NLLB_MODEL_DIR", str(DEFAULT_NLLB_DIR)))
translator = NllbTranslator(cache_dir=NLLB_MODEL_DIR, device=os.getenv("NLLB_DEVICE") or None)

app = FastAPI(title="EchoType Translation Server", version="1.0.0")


class TranslateRequest(BaseModel):
    text: str
    source: str
    target: str


@app.get("/api/health")
async def health() -> dict[str, object]:
    return {"status": "ok", "model_loaded": translator.model is not None}


@app.post("/api/translate")
async def translate(req: TranslateRequest) -> dict[str, str]:
    text = req.text.strip()
    if not text:
        return {"text": ""}
    if len(text) > MAX_TEXT_CHARS:
        raise HTTPException(status_code=413, detail=f"Text must be {MAX_TEXT_CHARS} characters or fewer.")
    try:
        result = await run_in_threadpool(translator.translate, text, req.source, req.target)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Translation failed: {exc}") from exc
    return {"text": result}
