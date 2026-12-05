"""
Serverul aplicației Talking Avatar (FastAPI).

Pipeline asincron:

  Ollama (tokeni) ──> segmentare în propoziții ──> [normalizare -> foneme -> viseme (+ TTS)]
         │                                                     │
         └── evenimente „token” (subtitrare live)              └── evenimente „utterance”

Producătorul citește tokenii de la LLM și, la fiecare propoziție completă,
lansează imediat o sarcină de procesare (asyncio.Task). Un consumator trimite
rezultatele către browser ÎN ORDINE, prin NDJSON (o linie JSON per eveniment).
Astfel, generarea textului, sinteza vocii și redarea animației se suprapun.

Pornire:  uvicorn app.main:app --reload   (din folderul backend)
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import llm, tts
from .config import settings
from .phonemes import en as en_g2p
from .segmenter import SentenceSegmenter
from .textnorm import normalize
from .visemes import VISEME_BLENDSHAPES, VISEME_LABELS, build_timeline

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger("avatar")

app = FastAPI(title="Talking Avatar 3D", version="1.0")


# ---------------------------------------------------------------------------
# Modele de date
# ---------------------------------------------------------------------------
class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    lang: Literal["ro", "en"] = "en"
    model: str | None = None
    history: list[ChatMessage] = []
    tts: Literal["browser", "piper", "none"] = "browser"
    rate: float = Field(1.0, ge=0.5, le=2.0)
    demo: bool = False


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    lang: Literal["ro", "en"] = "en"
    tts: Literal["browser", "piper", "none"] = "browser"
    rate: float = Field(1.0, ge=0.5, le=2.0)


# ---------------------------------------------------------------------------
# Procesarea unei propoziții: text -> viseme (+ audio)
# ---------------------------------------------------------------------------
async def build_utterance(index: int, raw_text: str, lang: str, engine: str, rate: float) -> dict | None:
    text = normalize(raw_text, lang)
    if not any(ch.isalpha() for ch in text):
        return None
    # Conversia fonetică e CPU-bound, dar foarte rapidă (< 1 ms / propoziție).
    timeline = build_timeline(text, lang, rate)
    event = {"type": "utterance", "index": index, "text": text, "lang": lang,
             "rate": rate, "tts": engine, **timeline.as_dict()}
    if engine == "piper":
        try:
            audio = await tts.synthesize(text, lang, timeline, rate)
        except Exception as exc:
            log.warning("Piper a eșuat (%s); se revine la vocea din browser.", exc)
            audio = None
        if audio:
            event.update(timeline.as_dict(), **audio)
        else:
            event["tts"] = "browser"
    return event


def _line(event: dict) -> bytes:
    return (json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8")


async def chat_events(req: ChatRequest) -> AsyncIterator[bytes]:
    out: asyncio.Queue = asyncio.Queue()
    pending: asyncio.Queue = asyncio.Queue()
    done = object()
    t0 = time.perf_counter()
    stats = {"ttft": None, "ttfu": None, "tokens": 0, "utterances": 0}

    async def producer() -> None:
        segmenter = SentenceSegmenter()
        index = 0
        full_text = ""

        def schedule(sentence: str) -> None:
            nonlocal index
            pending.put_nowait(asyncio.create_task(
                build_utterance(index, sentence, req.lang, req.tts, req.rate)))
            index += 1

        try:
            if req.demo:
                model = "demo"
                tokens = llm.stream_demo(req.message, req.lang)
            else:
                model = await llm.resolve_model(req.model)
                tokens = llm.stream_chat(req.message, [m.model_dump() for m in req.history],
                                         req.lang, model)
            await out.put({"type": "start", "model": model})
            async for token in tokens:
                if stats["ttft"] is None:
                    stats["ttft"] = round(time.perf_counter() - t0, 3)
                stats["tokens"] += 1
                full_text += token
                await out.put({"type": "token", "text": token})
                for sentence in segmenter.feed(token):
                    schedule(sentence)
            for sentence in segmenter.flush():
                schedule(sentence)
            await out.put({"type": "llm_done", "text": full_text})
        except llm.LLMError as exc:
            await out.put({"type": "error", "message": str(exc)})
        except Exception as exc:  # noqa: BLE001
            log.exception("Eroare în producer")
            await out.put({"type": "error", "message": f"Internal error: {exc}"})
        finally:
            await pending.put(None)

    async def consumer() -> None:
        while (task := await pending.get()) is not None:
            try:
                event = await task
            except Exception as exc:  # noqa: BLE001
                log.exception("Eroare la procesarea propoziției")
                await out.put({"type": "error", "message": str(exc)})
                continue
            if event is None:
                continue
            if stats["ttfu"] is None:
                stats["ttfu"] = round(time.perf_counter() - t0, 3)
            stats["utterances"] += 1
            await out.put(event)
        stats["total"] = round(time.perf_counter() - t0, 3)
        await out.put({"type": "done", "stats": stats})
        await out.put(done)

    tasks = [asyncio.create_task(producer()), asyncio.create_task(consumer())]
    try:
        while (event := await out.get()) is not done:
            yield _line(event)
    finally:
        for t in tasks:           # clientul s-a deconectat: oprim tot
            t.cancel()


# ---------------------------------------------------------------------------
# Rute API
# ---------------------------------------------------------------------------
@app.post("/api/chat")
async def chat(req: ChatRequest) -> StreamingResponse:
    return StreamingResponse(chat_events(req), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/speak")
async def speak(req: SpeakRequest) -> dict:
    """Text introdus direct (fără LLM) -> o singură „utterance”. Util pentru testare."""
    event = await build_utterance(0, req.text, req.lang, req.tts, req.rate)
    if event is None:
        raise HTTPException(400, "The text contains no words.")
    return event


@app.get("/api/config")
async def config() -> dict:
    return {
        "visemes": VISEME_BLENDSHAPES,
        "labels": VISEME_LABELS,
        "tts": tts.capabilities(),
        "g2p": {"ro": "reguli RegEx pe silabe", "en": en_g2p.g2p_backend()},
    }


@app.get("/api/models")
async def models() -> dict:
    try:
        return {"available": True, "models": await llm.list_models(),
                "default": settings.ollama_model or None}
    except Exception:
        return {"available": False, "models": [], "default": None}


@app.post("/api/warmup")
async def warmup(body: dict) -> dict:
    model = body.get("model")
    if not model:
        raise HTTPException(400, "The model is missing.")
    try:
        t = time.perf_counter()
        await llm.warmup(model)
        return {"ok": True, "seconds": round(time.perf_counter() - t, 2)}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


@app.get("/api/health")
async def health() -> dict:
    return {"ok": True}


# ---------------------------------------------------------------------------
# Frontend static (Three.js)
# ---------------------------------------------------------------------------
class NoCacheStaticFiles(StaticFiles):
    """Browserul revalidează fișierele la fiecare încărcare: după o modificare nu rămâne versiunea veche."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(settings.frontend_dir / "index.html", headers={"Cache-Control": "no-cache"})


app.mount("/", NoCacheStaticFiles(directory=settings.frontend_dir), name="frontend")
