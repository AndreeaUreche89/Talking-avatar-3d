"""
Conversie grafem -> fonem pentru limba engleză.

Engleza NU are ortografie fonetică („though”, „through”, „tough”), deci
regulile simple nu sunt suficiente. Folosim, în ordinea preferinței:

  1. biblioteca `g2p_en` (dicționarul CMU + rețea neuronală pentru cuvinte
     necunoscute) -> foneme ARPAbet;
  2. un set de reguli RegEx de rezervă, dacă `g2p_en` nu este instalată.

Rezultatul este exprimat în ARPAbet (AA, AE, AH, ..., ZH), alfabetul folosit
și de Rhubarb Lip Sync și de dicționarul CMU.
"""
from __future__ import annotations

import logging
import re
from functools import lru_cache

log = logging.getLogger(__name__)

_g2p = None
_g2p_checked = False


def _get_g2p():
    """Încarcă g2p_en o singură dată; întoarce None dacă nu e disponibilă."""
    global _g2p, _g2p_checked
    if not _g2p_checked:
        _g2p_checked = True
        try:
            from g2p_en import G2p  # type: ignore
            _g2p = G2p()
            log.info("g2p_en încărcat: se folosește dicționarul CMU pentru engleză.")
        except Exception as exc:  # pachet lipsă sau date NLTK lipsă
            log.warning("g2p_en indisponibil (%s); se folosesc regulile RegEx de rezervă.", exc)
    return _g2p


def g2p_backend() -> str:
    return "g2p_en (CMUdict)" if _get_g2p() else "reguli RegEx (rezervă)"


# ---------------------------------------------------------------------------
# Reguli de rezervă (aproximative, suficiente pentru viseme)
# ---------------------------------------------------------------------------
_RULES: list[tuple[re.Pattern, list[str]]] = [(re.compile(p), ph) for p, ph in [
    (r"tion", ["SH", "AH", "N"]), (r"sion", ["ZH", "AH", "N"]),
    (r"igh", ["AY"]), (r"ough", ["AO"]), (r"augh", ["AO"]),
    (r"th", ["TH"]), (r"sh", ["SH"]), (r"ch", ["CH"]), (r"ph", ["F"]),
    (r"wh", ["W"]), (r"ck", ["K"]), (r"ng", ["NG"]), (r"qu", ["K", "W"]),
    (r"oo", ["UW"]), (r"ee", ["IY"]), (r"ea", ["IY"]), (r"ou", ["AW"]),
    (r"ow", ["OW"]), (r"oa", ["OW"]), (r"a[iy]", ["EY"]), (r"oi|oy", ["OY"]),
    (r"au|aw", ["AO"]), (r"ew", ["UW"]), (r"er$", ["ER"]), (r"ir|ur|er", ["ER"]),
    (r"(?<=[aeiou][bcdfgklmnpstvz])e$", []),         # „e” mut final: make, time
    (r"^y(?=[aeiou])", ["Y"]), (r"y", ["IY"]),
    (r"a", ["AE"]), (r"e", ["EH"]), (r"i", ["IH"]), (r"o", ["AA"]), (r"u", ["AH"]),
    (r"x", ["K", "S"]), (r"c(?=[eiy])", ["S"]), (r"c", ["K"]), (r"g(?=[eiy])", ["JH"]),
    (r"j", ["JH"]), (r"g", ["G"]), (r"k", ["K"]), (r"w", ["W"]), (r"h", ["HH"]),
    (r"([bdflmnprstvz])\1?", None),                 # consoanele dublate: o singură dată
]]
_DIRECT = {"b": "B", "d": "D", "f": "F", "l": "L", "m": "M", "n": "N", "p": "P",
           "r": "R", "s": "S", "t": "T", "v": "V", "z": "Z"}


def _rules_g2p(word: str) -> list[str]:
    phones: list[str] = []
    pos = 0
    while pos < len(word):
        for pattern, out in _RULES:
            m = pattern.match(word, pos)
            if m:
                phones.extend(out if out is not None else [_DIRECT[m.group(1)]])
                pos = m.end()
                break
        else:
            pos += 1
    return phones


@lru_cache(maxsize=4096)
def word_to_phonemes(word: str) -> tuple[str, ...]:
    """Foneme ARPAbet pentru un cuvânt (cu cifra de accent, ex. „AH0”, la g2p_en)."""
    w = re.sub(r"[^a-z']", "", word.lower())
    if not w:
        return ()
    g2p = _get_g2p()
    if g2p is not None:
        return tuple(p for p in g2p(w) if p.strip() and p[0].isalpha())
    return tuple(_rules_g2p(w.replace("'", "")))


_VOWEL_DUR = 0.10
PHONEME_DURATION = {
    "AA": 0.12, "AE": 0.11, "AH": 0.08, "AO": 0.12, "AW": 0.15, "AY": 0.15,
    "EH": 0.10, "ER": 0.11, "EY": 0.13, "IH": 0.08, "IY": 0.11, "OW": 0.13,
    "OY": 0.15, "UH": 0.08, "UW": 0.11,
    "B": 0.065, "P": 0.075, "M": 0.07, "F": 0.08, "V": 0.065, "W": 0.06, "Y": 0.05,
    "D": 0.055, "T": 0.06, "N": 0.06, "L": 0.06, "R": 0.06, "S": 0.085, "Z": 0.075,
    "TH": 0.075, "DH": 0.045, "K": 0.065, "G": 0.06, "NG": 0.07, "HH": 0.055,
    "SH": 0.09, "ZH": 0.08, "CH": 0.09, "JH": 0.085,
}


def split_stress(phone: str) -> tuple[str, int | None]:
    """„AH0” -> („AH”, 0); consoanele nu au accent."""
    if phone and phone[-1].isdigit():
        return phone[:-1], int(phone[-1])
    return phone, None
