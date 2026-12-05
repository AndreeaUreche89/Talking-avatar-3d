"""
Modulul TTS + foneme.

Două moduri de sinteză vocală:

  * „browser” (implicit): serverul trimite doar textul și visemele, iar vocea
    este produsă în browser cu Web Speech API (speechSynthesis). Nu necesită
    nicio instalare; sincronizarea se face pe evenimentele de cuvânt (onboundary).

  * „piper” (opțional, offline, calitate mai bună): serverul generează un WAV
    cu Piper TTS (are voci românești și englezești). Visemele estimate sunt
    re-scalate la durata reală a fișierului audio. Pentru engleză, dacă Rhubarb
    Lip Sync este instalat, visemele sunt extrase direct din semnalul audio.
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import shutil
import tempfile
import wave
from pathlib import Path

from .config import settings
from .visemes import Timeline, from_rhubarb, rescale

log = logging.getLogger(__name__)


def piper_available(lang: str) -> bool:
    model = settings.piper_model_ro if lang == "ro" else settings.piper_model_en
    return bool(model) and Path(model).is_file() and shutil.which(settings.piper_bin) is not None


def rhubarb_available() -> bool:
    return shutil.which(settings.rhubarb_bin) is not None


def capabilities() -> dict:
    return {
        "browser": True,
        "piper": {"ro": piper_available("ro"), "en": piper_available("en")},
        "rhubarb": rhubarb_available(),
    }


async def _run(*args: str, stdin: bytes | None = None, timeout: float = 60.0) -> bytes:
    """Rulează un program extern (Piper, Rhubarb) fără să blocheze serverul și întoarce stdout."""
    proc = await asyncio.create_subprocess_exec(
        *args, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE)
    out, err = await asyncio.wait_for(proc.communicate(stdin), timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"{Path(args[0]).name} a eșuat: {err.decode(errors='ignore')[:300]}")
    return out


def _wav_duration(path: Path) -> float:
    """Durata exactă a fișierului WAV = număr de eșantioane / frecvența de eșantionare."""
    with wave.open(str(path), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


async def synthesize(text: str, lang: str, timeline: Timeline, rate: float = 1.0) -> dict | None:
    """
    Generează audio cu Piper. Întoarce {"audio": base64 WAV, "mime": ...} și
    actualizează `timeline` pe loc, sau None dacă Piper nu este disponibil.
    """
    if not piper_available(lang):
        return None
    model = settings.piper_model_ro if lang == "ro" else settings.piper_model_en
    # Pe Windows, fișierul WAV poate fi încă blocat o clipă (antivirus, indexare)
    # când se șterge folderul temporar; o eroare la ștergere nu trebuie să
    # arunce audio-ul deja generat.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        wav = Path(tmp) / "utt.wav"
        # length_scale e invers vitezei: 0.5 = de două ori mai repede
        await _run(settings.piper_bin, "--model", model, "--output_file", str(wav),
                   "--length_scale", f"{1.0 / max(rate, 0.3):.3f}", stdin=text.encode("utf-8"))
        # visemele estimate din text se întind/comprimă pe durata reală a vocii
        rescale(timeline, _wav_duration(wav))

        if lang == "en" and rhubarb_available():
            try:
                dialog = Path(tmp) / "dialog.txt"
                dialog.write_text(text, encoding="utf-8")
                raw = await _run(settings.rhubarb_bin, "-f", "json", "--extendedShapes", "GHX",
                                 "--dialogFile", str(dialog), "-q", str(wav))
                from_rhubarb(json.loads(raw)["mouthCues"], timeline)
                timeline_source = "rhubarb"
            except Exception as exc:          # Rhubarb e un plus, nu o cerință
                log.warning("Rhubarb a eșuat, se păstrează visemele estimate: %s", exc)
                timeline_source = "g2p"
        else:
            timeline_source = "g2p"

        return {"audio": base64.b64encode(wav.read_bytes()).decode("ascii"),
                "mime": "audio/wav", "source": timeline_source}
