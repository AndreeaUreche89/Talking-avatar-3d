"""
Foneme -> viseme -> blendshape-uri și construirea liniei temporale (timeline).

O VISEMĂ este forma vizibilă a gurii pentru un grup de foneme care arată la
fel din exterior (de ex. /p/, /b/, /m/ au toate buzele închise). Folosim
matricea de mapare din cerințele proiectului, plus două stări auxiliare:

  SIL  – repaus (pauze, punctuație)
  SH   – extensie opțională pentru ș, j, ce/ci, ge/gi (buze ușor rotunjite);
         poate fi dezactivată cu USE_SH_VISEME = False -> aceste foneme
         cad în grupa LDT, exact ca în matricea de bază.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .phonemes import en as en_g2p
from .phonemes import ro as ro_g2p

USE_SH_VISEME = True

# ---------------------------------------------------------------------------
# Matricea viseme -> blendshape-uri (nume standard Apple ARKit)
# ---------------------------------------------------------------------------
# Coloana „Stare model 3D” din cerințe, tradusă în greutăți ARKit [0..1].
# Cerințele folosesc nume generice („Mouth_Smile”); ARKit le are pe părți
# (Left/Right), așa că le scriem explicit pe ambele.
VISEME_BLENDSHAPES: dict[str, dict[str, float]] = {
    "SIL": {},
    # A, AH, O, UH -> deschidere mare, rotundă: Jaw_Open + Mouth_Funnel
    "AA":  {"jawOpen": 0.55, "mouthFunnel": 0.35},
    # E, EH, AE, I -> deschidere medie, întinsă lateral: Mouth_Smile + Jaw_Open (mic)
    "EE":  {"mouthSmileLeft": 0.45, "mouthSmileRight": 0.45, "jawOpen": 0.20},
    # B, M, P -> buze complet închise: Mouth_Close
    "MBP": {"mouthClose": 0.90},
    # F, V -> dinții superiori ating buza inferioară: Mouth_Shrug_Lower
    # (+ mouthUpperUp mic, ca să se vadă dinții de sus)
    "FV":  {"mouthShrugLower": 0.80, "mouthUpperUpLeft": 0.25, "mouthUpperUpRight": 0.25,
            "jawOpen": 0.06},
    # W, OO -> buze strânse, aduse în față: Mouth_Pucker
    "WOO": {"mouthPucker": 0.90, "jawOpen": 0.08},
    # L, D, T, N, S -> gura ușor întredeschisă, dinți vizibili: Jaw_Open (minim) + Mouth_Stretch
    "LDT": {"jawOpen": 0.12, "mouthStretchLeft": 0.35, "mouthStretchRight": 0.35},
    # extensie: ș, j, ce/ci, ge/gi
    "SH":  {"mouthFunnel": 0.55, "mouthPucker": 0.20, "jawOpen": 0.10},
}

VISEME_LABELS = {
    "SIL": "Repaus", "AA": "A / AH / O / UH", "EE": "E / EH / AE / I", "MBP": "B / M / P",
    "FV": "F / V", "WOO": "W / OO", "LDT": "L / D / T / N / S", "SH": "Ș / J / CI / GI",
}

# ---------------------------------------------------------------------------
# Foneme -> viseme
# ---------------------------------------------------------------------------
_SH = "SH" if USE_SH_VISEME else "LDT"

RO_PHONEME_TO_VISEME = {
    "a": "AA", "@": "AA", "o": "AA",
    "e": "EE", "i": "EE", "1": "EE", "j": "EE", "e_": "EE",
    "u": "WOO", "w": "WOO", "o_": "WOO",
    "b": "MBP", "m": "MBP", "p": "MBP",
    "f": "FV", "v": "FV",
    "l": "LDT", "d": "LDT", "t": "LDT", "n": "LDT", "s": "LDT", "z": "LDT",
    "r": "LDT", "k": "LDT", "g": "LDT", "h": "LDT", "ts": "LDT",
    "S": _SH, "Z": _SH, "tS": _SH, "dZ": _SH,
}

# Diftongii ARPAbet sunt descompuși în două viseme (început -> sfârșit).
EN_PHONEME_TO_VISEME = {
    "AA": ["AA"], "AH": ["AA"], "AO": ["AA"], "UH": ["AA"],
    "AW": ["AA", "WOO"], "AY": ["AA", "EE"], "OW": ["AA", "WOO"], "OY": ["AA", "EE"],
    "EH": ["EE"], "AE": ["EE"], "IH": ["EE"], "IY": ["EE"], "EY": ["EE"], "Y": ["EE"],
    "UW": ["WOO"], "W": ["WOO"],
    "B": ["MBP"], "M": ["MBP"], "P": ["MBP"],
    "F": ["FV"], "V": ["FV"],
    "L": ["LDT"], "D": ["LDT"], "T": ["LDT"], "N": ["LDT"], "S": ["LDT"], "Z": ["LDT"],
    "TH": ["LDT"], "DH": ["LDT"], "R": ["LDT"], "K": ["LDT"], "G": ["LDT"],
    "NG": ["LDT"], "HH": ["LDT"], "ER": ["LDT"],
    "SH": [_SH], "ZH": [_SH], "CH": [_SH], "JH": [_SH],
}

# Rhubarb Lip Sync folosește formele de gură Preston Blair A..H, X.
RHUBARB_TO_VISEME = {
    "A": "MBP", "B": "LDT", "C": "EE", "D": "AA", "E": "AA",
    "F": "WOO", "G": "FV", "H": "LDT", "X": "SIL",
}

# Pauze după semnele de punctuație (secunde, la viteză 1.0)
PUNCT_PAUSE = {",": 0.18, ";": 0.25, ":": 0.22, ".": 0.32, "!": 0.32, "?": 0.32, "…": 0.40}
MIN_EVENT = 0.035      # o visemă mai scurtă de 35 ms nu se mai vede pe ecran
TAIL_SILENCE = 0.12

_RE_TOKEN = re.compile(r"[^\W\d_]+(?:[-'’][^\W\d_]+)*|[.,;:!?…]")


@dataclass
class Timeline:
    visemes: list[dict] = field(default_factory=list)   # {v, t, d, a}
    words: list[dict] = field(default_factory=list)     # {text, c, t, d}
    phonemes: list[dict] = field(default_factory=list)  # debug: {word, syllables}
    duration: float = 0.0

    def as_dict(self) -> dict:
        return {"visemes": self.visemes, "words": self.words,
                "phonemes": self.phonemes, "duration": round(self.duration, 3)}


def _word_units(word: str, lang: str) -> tuple[list[tuple[str, float, float]], list]:
    """(visemă, durată, amplitudine) pentru un cuvânt + fonemele pentru debug."""
    units: list[tuple[str, float, float]] = []
    if lang == "ro":
        syllables = ro_g2p.word_to_phonemes(word)
        for syl in syllables:
            for ph in syl:
                units.append((RO_PHONEME_TO_VISEME.get(ph, "LDT"),
                              ro_g2p.PHONEME_DURATION.get(ph, 0.07),
                              ro_g2p.PHONEME_AMPLITUDE.get(ph, 1.0)))
        return units, syllables

    phones = en_g2p.word_to_phonemes(word)
    for ph in phones:
        base, stress = en_g2p.split_stress(ph)
        visemes = EN_PHONEME_TO_VISEME.get(base, ["LDT"])
        dur = en_g2p.PHONEME_DURATION.get(base, 0.07)
        amp = 1.0
        if stress == 1:
            dur *= 1.2                       # vocală accentuată: mai lungă
        elif stress == 0:
            dur *= 0.85
            amp = 0.75                       # vocală neaccentuată: mai puțin deschisă
        for v in visemes:
            units.append((v, dur / len(visemes), amp))
    return units, [list(phones)]


def build_timeline(text: str, lang: str = "ro", rate: float = 1.0) -> Timeline:
    """
    Construiește linia temporală a visemelor pentru un text deja normalizat.

    `rate` > 1 = vorbire mai rapidă. Visemele consecutive identice sunt unite,
    ca avatarul să nu „tremure” între două stări la fel.
    """
    lang = "ro" if lang.lower().startswith("ro") else "en"
    rate = max(0.3, min(rate, 3.0))
    tl = Timeline()
    t = 0.0

    def push(v: str, d: float, a: float = 1.0) -> None:
        nonlocal t
        d /= rate
        last = tl.visemes[-1] if tl.visemes else None
        if last and last["v"] == v:
            last["d"] = round(last["d"] + d, 4)
            last["a"] = round(max(last["a"], a), 2)
        else:
            tl.visemes.append({"v": v, "t": round(t, 4), "d": round(d, 4), "a": round(a, 2)})
        t += d

    for m in _RE_TOKEN.finditer(text):
        token = m.group()
        if token in PUNCT_PAUSE:
            push("SIL", PUNCT_PAUSE[token])
            continue
        start = t
        units, debug = _word_units(token, lang)
        for v, d, a in units:
            push(v, max(d, MIN_EVENT * rate), a)
        tl.words.append({"text": token, "c": m.start(), "t": round(start, 4),
                         "d": round(t - start, 4)})
        tl.phonemes.append({"word": token, "syllables": debug})

    push("SIL", TAIL_SILENCE)
    tl.duration = t
    return tl


def rescale(tl: Timeline, target_duration: float) -> Timeline:
    """Întinde/comprimă timeline-ul ca să se potrivească exact cu audio-ul real."""
    if tl.duration <= 0 or target_duration <= 0:
        return tl
    k = target_duration / tl.duration
    for ev in tl.visemes:
        ev["t"], ev["d"] = round(ev["t"] * k, 4), round(ev["d"] * k, 4)
    for w in tl.words:
        w["t"], w["d"] = round(w["t"] * k, 4), round(w["d"] * k, 4)
    tl.duration = target_duration
    return tl


def from_rhubarb(cues: list[dict], tl: Timeline) -> Timeline:
    """Înlocuiește visemele estimate cu cele extrase de Rhubarb din audio."""
    tl.visemes = [{"v": RHUBARB_TO_VISEME.get(c["value"], "LDT"), "t": round(c["start"], 4),
                   "d": round(c["end"] - c["start"], 4), "a": 1.0} for c in cues]
    if tl.visemes:
        tl.duration = max(tl.duration, tl.visemes[-1]["t"] + tl.visemes[-1]["d"])
    return tl
