"""
Normalizarea textului înainte de TTS și de conversia în foneme.

Textul generat de LLM conține adesea markdown, emoji, link-uri și cifre.
Toate acestea trebuie eliminate sau transformate în cuvinte, altfel vocea
(TTS) ar pronunța ceva ce modulul de foneme nu vede, iar buzele s-ar
desincroniza. De aceea ACELAȘI text normalizat este trimis și la TTS și la
generatorul de viseme.
"""
from __future__ import annotations

import re

# ---------------------------------------------------------------------------
# Curățare markdown / emoji / URL
# ---------------------------------------------------------------------------
_RE_MD_LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_RE_URL = re.compile(r"https?://\S+|www\.\S+")
_RE_MD_CHARS = re.compile(r"[*_`#>~|\\]+")
_RE_EMOJI = re.compile(
    "["
    "\U0001F000-\U0001FAFF"  # emoji, simboluri, pictograme
    "\U00002600-\U000027BF"  # simboluri diverse, dingbats
    "\U0000FE0F"             # variation selector
    "\U0000200D"             # zero width joiner
    "]+"
)
_RE_LIST_MARK = re.compile(r"^\s*(?:[-•]|\d+[.)])\s+", re.MULTILINE)
_RE_SPACES = re.compile(r"[ \t\r\f\v]+")
_RE_SPACE_BEFORE_PUNCT = re.compile(r"\s+([.,;:!?…])")


def clean_for_speech(text: str) -> str:
    """Elimină elementele care nu se citesc cu voce tare."""
    text = _RE_MD_LINK.sub(r"\1", text)
    text = _RE_URL.sub(" ", text)
    text = _RE_LIST_MARK.sub("", text)
    text = _RE_MD_CHARS.sub(" ", text)
    text = _RE_EMOJI.sub(" ", text)
    text = text.replace("ş", "ș").replace("ţ", "ț").replace("Ş", "Ș").replace("Ţ", "Ț")
    text = _RE_SPACES.sub(" ", text)
    return text.strip()


# ---------------------------------------------------------------------------
# Numere -> cuvinte (română)
# ---------------------------------------------------------------------------
_RO_UNITS_M = ["zero", "unu", "doi", "trei", "patru", "cinci", "șase", "șapte", "opt", "nouă"]
_RO_UNITS_F = ["zero", "una", "două", "trei", "patru", "cinci", "șase", "șapte", "opt", "nouă"]
_RO_TEENS = [
    "zece", "unsprezece", "doisprezece", "treisprezece", "paisprezece",
    "cincisprezece", "șaisprezece", "șaptesprezece", "optsprezece", "nouăsprezece",
]
_RO_TENS = ["", "", "douăzeci", "treizeci", "patruzeci", "cincizeci",
            "șaizeci", "șaptezeci", "optzeci", "nouăzeci"]


def _ro_below_100(n: int, fem: bool = False) -> str:
    units = _RO_UNITS_F if fem else _RO_UNITS_M
    if n < 10:
        return units[n]
    if n < 20:
        if n == 12 and fem:
            return "douăsprezece"
        return _RO_TEENS[n - 10]
    tens, unit = divmod(n, 10)
    if unit == 0:
        return _RO_TENS[tens]
    return f"{_RO_TENS[tens]} și {units[unit]}"


def _ro_below_1000(n: int, fem: bool = False) -> str:
    hundreds, rest = divmod(n, 100)
    parts = []
    if hundreds == 1:
        parts.append("o sută")
    elif hundreds > 1:
        parts.append(f"{_RO_UNITS_F[hundreds]} sute")
    if rest or not parts:
        parts.append(_ro_below_100(rest, fem))
    return " ".join(parts)


def _ro_needs_de(n: int) -> bool:
    """În română: „douăzeci DE mii”, dar „nouăsprezece mii”."""
    last_two = n % 100
    return n >= 20 and not (1 <= last_two <= 19)


def _ro_scale(n: int, one: str, many: str) -> str:
    if n == 1:
        return one
    words = _ro_below_1000(n, fem=True)
    return f"{words} {'de ' if _ro_needs_de(n) else ''}{many}"


def number_to_words_ro(n: int) -> str:
    if n < 0:
        return "minus " + number_to_words_ro(-n)
    if n >= 1_000_000_000:
        return " ".join(_RO_UNITS_M[int(d)] for d in str(n))  # citire cifră cu cifră
    millions, rest = divmod(n, 1_000_000)
    thousands, units = divmod(rest, 1000)
    parts = []
    if millions:
        parts.append(_ro_scale(millions, "un milion", "milioane"))
    if thousands:
        parts.append(_ro_scale(thousands, "o mie", "mii"))
    if units or not parts:
        parts.append(_ro_below_1000(units))
    return " ".join(parts)


# ---------------------------------------------------------------------------
# Numere -> cuvinte (engleză)
# ---------------------------------------------------------------------------
_EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
            "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
            "seventeen", "eighteen", "nineteen"]
_EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def _en_below_1000(n: int) -> str:
    hundreds, rest = divmod(n, 100)
    parts = []
    if hundreds:
        parts.append(f"{_EN_ONES[hundreds]} hundred")
    if rest or not parts:
        if rest < 20:
            parts.append(_EN_ONES[rest])
        else:
            tens, unit = divmod(rest, 10)
            parts.append(_EN_TENS[tens] + (f" {_EN_ONES[unit]}" if unit else ""))
    return " ".join(parts)


def number_to_words_en(n: int) -> str:
    if n < 0:
        return "minus " + number_to_words_en(-n)
    if n >= 1_000_000_000:
        return " ".join(_EN_ONES[int(d)] for d in str(n))
    millions, rest = divmod(n, 1_000_000)
    thousands, units = divmod(rest, 1000)
    parts = []
    if millions:
        parts.append(f"{_en_below_1000(millions)} million")
    if thousands:
        parts.append(f"{_en_below_1000(thousands)} thousand")
    if units or not parts:
        parts.append(_en_below_1000(units))
    return " ".join(parts)


# ---------------------------------------------------------------------------
# Expandarea numerelor din text
# ---------------------------------------------------------------------------
_RE_NUMBER = re.compile(r"(?<![\w])(-?\d{1,3}(?:[ .]\d{3})+|-?\d+)(?:([.,])(\d+))?(\s*%)?")


def expand_numbers(text: str, lang: str) -> str:
    to_words = number_to_words_ro if lang == "ro" else number_to_words_en
    point = "virgulă" if lang == "ro" else "point"
    percent = "la sută" if lang == "ro" else "percent"

    def repl(m: re.Match) -> str:
        integer = int(re.sub(r"[ .]", "", m.group(1)))
        out = to_words(integer)
        if m.group(3):
            out += f" {point} " + " ".join(to_words(int(d)) for d in m.group(3))
        if m.group(4):
            out += f" {percent}"
        return f" {out} "

    return _RE_SPACES.sub(" ", _RE_NUMBER.sub(repl, text)).strip()


def normalize(text: str, lang: str) -> str:
    """Pipeline complet: curățare + numere în cuvinte."""
    text = expand_numbers(clean_for_speech(text), lang)
    return _RE_SPACE_BEFORE_PUNCT.sub(r"\1", text)
