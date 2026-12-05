"""
Clientul pentru Ollama, în mod streaming.

Ollama expune un API HTTP local (implicit http://localhost:11434). Cu
`"stream": true`, endpoint-ul /api/chat întoarce câte o linie JSON (NDJSON)
pentru fiecare token generat, deci putem procesa răspunsul pe măsură ce apare.

Include și un generator DEMO care simulează streaming-ul, ca aplicația să poată
fi prezentată și pe un calculator fără Ollama instalat.
"""
from __future__ import annotations

import asyncio
import json
import random
import re
from collections.abc import AsyncIterator

import httpx

from .config import LANG_REMINDERS, SYSTEM_PROMPTS, settings


class LLMError(RuntimeError):
    pass


async def list_models() -> list[str]:
    async with httpx.AsyncClient(timeout=3.0, trust_env=False) as client:
        r = await client.get(f"{settings.ollama_url}/api/tags")
        r.raise_for_status()
        return [m["name"] for m in r.json().get("models", [])]


async def resolve_model(requested: str | None) -> str:
    if requested:
        return requested
    if settings.ollama_model:
        return settings.ollama_model
    try:
        models = await list_models()
    except httpx.HTTPError as exc:
        raise LLMError(
            f"Cannot connect to Ollama ({settings.ollama_url}). Start Ollama "
            "or enable \"Demo mode\" in the interface."
        ) from exc
    if not models:
        raise LLMError("Ollama is running but has no model installed. "
                       "Run for example: ollama pull llama3.2")
    return models[0]


async def warmup(model: str) -> None:
    """Încarcă modelul în memorie dinainte (primul răspuns nu mai așteaptă încărcarea)."""
    async with httpx.AsyncClient(timeout=120.0, trust_env=False) as client:
        await client.post(f"{settings.ollama_url}/api/generate",
                          json={"model": model, "prompt": "", "keep_alive": settings.ollama_keep_alive})


async def stream_chat(message: str, history: list[dict], lang: str, model: str) -> AsyncIterator[str]:
    """Generează tokenii răspunsului unul câte unul."""
    messages = [{"role": "system", "content": SYSTEM_PROMPTS[lang]}]
    messages += [m for m in history[-8:] if m.get("role") in ("user", "assistant")]
    messages.append({"role": "user", "content": f"{message}\n\n{LANG_REMINDERS[lang]}"})
    payload = {
        "model": model,
        "messages": messages,
        "stream": True,
        "keep_alive": settings.ollama_keep_alive,   # modelul rămâne încărcat între cereri
        "options": {"temperature": settings.temperature, "num_predict": settings.max_tokens},
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, read=120.0), trust_env=False) as client:
            async with client.stream("POST", f"{settings.ollama_url}/api/chat", json=payload) as r:
                if r.status_code != 200:
                    body = (await r.aread()).decode(errors="ignore")
                    raise LLMError(f"Ollama responded with {r.status_code}: {body[:200]}")
                async for line in r.aiter_lines():
                    if not line.strip():
                        continue
                    chunk = json.loads(line)
                    if "error" in chunk:
                        raise LLMError(chunk["error"])
                    token = chunk.get("message", {}).get("content", "")
                    if token:
                        yield token
                    if chunk.get("done"):
                        break
    except httpx.ConnectError as exc:
        raise LLMError(
            f"Cannot connect to Ollama ({settings.ollama_url}). Start Ollama "
            "or enable \"Demo mode\" in the interface."
        ) from exc


# ---------------------------------------------------------------------------
# Mod DEMO (fără Ollama)
# ---------------------------------------------------------------------------
_DEMO_ANSWERS = {
    "ro": [
        "Bună ziua! Sunt un avatar 3D care vorbește în timp real. Textul meu este transformat "
        "în foneme, iar fonemele devin viseme, adică forme ale gurii. Fiecare visemă activează "
        "câteva blendshape-uri, iar trecerea dintre ele este netezită prin interpolare liniară.",
        "Limba română se scrie aproape cum se pronunță, așa că pot deduce sunetele direct din "
        "silabe, cu reguli simple. De exemplu, în cuvântul ciorbă, grupul ci se citește ca un "
        "singur sunet. Pentru engleză folosesc un dicționar de pronunție.",
        "Mulțumesc pentru întrebare! Acum rulez în modul demonstrativ, fără model lingvistic. "
        "Când pornești Ollama, răspunsurile vor fi generate de inteligența artificială, "
        "cuvânt cu cuvânt.",
    ],
    "en": [
        "Hello! I am a talking 3D avatar animated in real time. My words are turned into "
        "phonemes, the phonemes become visemes, and each viseme drives a few blendshapes. "
        "Linear interpolation keeps every transition smooth.",
        "English spelling is not phonetic, so I look words up in a pronunciation dictionary "
        "before mapping the sounds to mouth shapes. Words like through and tough look similar "
        "but sound very different.",
        "Thanks for asking! I am running in demo mode right now, without a language model. "
        "Start Ollama and my answers will be generated live, token by token.",
    ],
}
_demo_counter = 0


async def stream_demo(message: str, lang: str) -> AsyncIterator[str]:
    """Simulează tokenii unui LLM (fragmente de 1-4 caractere, cu mică întârziere)."""
    global _demo_counter
    answers = _DEMO_ANSWERS[lang]
    text = answers[_demo_counter % len(answers)]
    _demo_counter += 1
    await asyncio.sleep(0.25)                     # „time to first token” simulat
    for piece in re.findall(r"\s*\S{1,4}", text):
        yield piece
        await asyncio.sleep(random.uniform(0.015, 0.045))
