import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from src.backend.asr import MyanmarASRService

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_MODEL_DIR = PROJECT_ROOT / "models" / "myanmar_asr"
MAX_AUDIO_BYTES = 25 * 1024 * 1024


class _BackendState:
    def __init__(self) -> None:
        self.service: MyanmarASRService | None = None
        self.status: str = "loading"
        self.error: str = ""
        self.device: str = "cpu"


state = _BackendState()


def _initialize_model() -> None:
    model_dir = Path(os.getenv("MYANMAR_ASR_MODEL_DIR", str(DEFAULT_MODEL_DIR)))
    device = os.getenv("MYANMAR_ASR_DEVICE") or None
    try:
        service = MyanmarASRService(model_dir=model_dir, device=device)
        state.service = service
        state.device = service.device
        state.status = "ok"
        state.error = ""
    except Exception as exc:
        state.status = "error"
        state.error = str(exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    loader = threading.Thread(target=_initialize_model, daemon=True)
    loader.start()
    yield


app = FastAPI(title="Myanmar ASR Local Backend", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict[str, object]:
    return {
        "status": state.status,
        "model_ready": state.status == "ok" and state.service is not None,
        "device": state.device,
        "detail": state.error,
    }


@app.post("/api/transcribe")
async def transcribe(file: UploadFile = File(...)) -> dict[str, object]:
    if state.status == "loading" or state.service is None:
        if state.status == "error":
            raise HTTPException(status_code=503, detail=f"Model load failed: {state.error}")
        raise HTTPException(status_code=503, detail="Model is still downloading or loading. Please wait.")

    audio_bytes = await file.read(MAX_AUDIO_BYTES + 1)
    await file.close()

    if not audio_bytes:
        raise HTTPException(status_code=400, detail="The audio file is empty.")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio must be 25 MB or smaller.")

    try:
        text, duration_sec = await run_in_threadpool(
            state.service.transcribe_bytes,
            audio_bytes,
            file.filename or "audio.wav",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}") from exc

    return {"text": text, "duration_sec": duration_sec, "device": state.device}

