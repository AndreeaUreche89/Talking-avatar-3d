"""Setările aplicației, citite din variabile de mediu (sau din fișierul .env)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _load_dotenv(path: Path) -> None:
    """Încărcare minimală a unui fișier .env (fără dependențe externe)."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv(ROOT / ".env")


def _path(name: str, default: str = "") -> str:
    """Căile relative din .env sunt relative la folderul proiectului (dacă există acolo)."""
    value = os.getenv(name, default)
    if value and not Path(value).is_absolute() and (ROOT / value).exists():
        return str(ROOT / value)
    return value


@dataclass(frozen=True)
class Settings:
    ollama_url: str = os.getenv("OLLAMA_URL", "http://localhost:11434")
    ollama_model: str = os.getenv("OLLAMA_MODEL", "")          # gol = primul model instalat
    ollama_keep_alive: str = os.getenv("OLLAMA_KEEP_ALIVE", "15m")
    max_tokens: int = int(os.getenv("MAX_TOKENS", "350"))
    temperature: float = float(os.getenv("TEMPERATURE", "0.7"))

    # TTS pe server (opțional). Fără ele, vorbirea se face în browser (Web Speech API).
    piper_bin: str = _path("PIPER_BIN", "piper")
    piper_model_ro: str = _path("PIPER_MODEL_RO")      # ex. ro_RO-mihai-medium.onnx
    piper_model_en: str = _path("PIPER_MODEL_EN")      # ex. en_US-lessac-medium.onnx
    rhubarb_bin: str = _path("RHUBARB_BIN", "rhubarb")

    frontend_dir: Path = ROOT / "frontend"


settings = Settings()

SYSTEM_PROMPTS = {
    "ro": (
        "Ești un avatar 3D vorbitor, prietenos și concis. Răspunde DOAR în limba română, "
        "cu diacritice, în 2-4 propoziții scurte și naturale, potrivite pentru a fi rostite "
        "cu voce tare. Nu folosi markdown, liste, emoji sau cod."
    ),
    "en": (
        "You are a friendly, concise talking 3D avatar. The user may write in Romanian or any "
        "other language: understand it, but ALWAYS answer ONLY in English, never in the user's "
        "language. Use 2-4 short, natural sentences meant to be spoken aloud. Do not use "
        "markdown, lists, emoji or code."
    ),
}

# Adăugat la ultimul mesaj al utilizatorului: modelele mici tind să răspundă în limba
# întrebării, ignorând promptul de sistem.
LANG_REMINDERS = {
    "ro": "(Răspunde în limba română.)",
    "en": "(Reply in English only, even if my message is in Romanian.)",
}
