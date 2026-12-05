"""
Conversie grafem -> fonem pentru limba română, pe bază de reguli RegEx.

Româna are o ortografie aproape fonetică: aproape fiecare literă are o singură
pronunție, iar excepțiile (ce/ci, ge/gi, che/chi, ghe/ghi, diftongii, „i” final
asilabic) depind doar de contextul imediat. De aceea nu avem nevoie de un
dicționar de pronunție ca la engleză: este suficient un set ordonat de reguli
RegEx aplicate pe fiecare SILABĂ.

Etape:
  1. despărțirea în silabe (reguli simplificate din gramatica limbii române);
  2. aplicarea regulilor RegEx pe fiecare silabă -> listă de foneme.

Faptul că regulile lucrează pe silabă rezolvă elegant distincția vocală /
semivocală: în „fi-a-ră” (hiat) „i” rămâne vocală, iar în „iar-nă” (diftong)
același „i” devine semivocala [j], fără nicio regulă suplimentară.

Inventar de foneme (notație SAMPA simplificată):
  vocale:      a  @ (ă)  1 (â/î)  e  i  o  u
  semivocale:  j (i asilabic)  w (u asilabic)  e_ (e din „ea”)  o_ (o din „oa”)
  consoane:    b d f g h k l m n p r s t v z  tS (ce/ci)  dZ (ge/gi)
               S (ș)  ts (ț)  Z (j)
"""
from __future__ import annotations

import re
from dataclasses import dataclass

VOWELS = "aăâeiîou"
CONSONANTS = "bcdfghjklmnpqrsștțvwxyz"

# ---------------------------------------------------------------------------
# 1. DESPĂRȚIREA ÎN SILABE
# ---------------------------------------------------------------------------

# Nucleele silabice: triftongi, diftongi, apoi vocale simple.
# Ordinea alternativelor contează: regex-ul încearcă întâi grupurile lungi.
_RE_NUCLEUS = re.compile(
    r"eai|eau|iai|iau|ioa|oai"                       # triftongi
    r"|ea|oa|ia|ie|io|iu|ua|uă"                       # diftongi ascendenți
    r"|ai|ei|oi|ui|ăi|âi|îi|au|eu|ou|ău|âu|îu"        # diftongi descendenți
    r"|[aăâeiîou]"
)
_RE_VOWEL_RUN = re.compile(rf"[{VOWELS}]+")
_RE_CONS_UNIT = re.compile(r"ch|gh|.")              # „ch”/„gh” = o singură consoană

# Grupuri de 3 consoane care se despart după a doua (VCC-CV): punc-te, sculp-tor
_CC_C_EXCEPTIONS = {"lpt", "mpt", "nct", "ncț", "ncș", "ndv", "rct", "rtf", "stm"}
# Consoană + lichidă rămân împreună în silaba următoare (VC-CV -> V-CCV): a-cru, co-bra
_MUTA_CUM_LIQUIDA = re.compile(r"^(?:[bcdfghptv]|ch|gh)[lr]$")


@dataclass
class Syllable:
    text: str
    final_i_glide: bool = False   # „i” final asilabic (lupi, ochi, pomi)


def _split_vowel_run(run: str, at_word_end: bool, after_consonant: bool) -> list[str]:
    # Hiat la final de cuvânt după consoană: fa-mi-li-e, Ma-ri-a, po-e-zi-e
    if at_word_end and after_consonant and run in ("ie", "ia"):
        return list(run)
    return _RE_NUCLEUS.findall(run)


def _split_cluster(cluster: str) -> int:
    """Întoarce câte consoane din grupul intervocalic rămân la silaba din stânga."""
    units = _RE_CONS_UNIT.findall(cluster)
    n = len(units)
    if n <= 1:
        return 0                                    # V-CV
    if n == 2:
        return 0 if _MUTA_CUM_LIQUIDA.match(cluster) else 1   # V-CCV sau VC-CV
    if "".join(units[:3]) in _CC_C_EXCEPTIONS:
        return len(units[0]) + len(units[1])        # VCC-CV
    return len(units[0])                            # VC-CCV


def syllabify(word: str) -> list[Syllable]:
    """Desparte un cuvânt (litere mici, fără cratimă) în silabe."""
    w = word.lower()
    if not w:
        return []

    # Localizăm nucleele (start, end) pe baza secvențelor de vocale.
    nuclei: list[tuple[int, int]] = []
    for m in _RE_VOWEL_RUN.finditer(w):
        pos = m.start()
        parts = _split_vowel_run(
            m.group(), at_word_end=m.end() == len(w),
            after_consonant=m.start() > 0 and w[m.start() - 1] not in VOWELS,
        )
        for part in parts:
            nuclei.append((pos, pos + len(part)))
            pos += len(part)

    if not nuclei:                                  # ex.: „ș”, „pst”
        return [Syllable(w)]

    # „i” final asilabic după consoană (lupi, ochi): se lipește de silaba anterioară.
    final_glide = False
    last_start, last_end = nuclei[-1]
    if (len(nuclei) > 1 and w[last_start:last_end] == "i" and last_end == len(w)
            and w[last_start - 1] not in VOWELS):
        nuclei.pop()
        final_glide = True

    # Stabilim granițele între silabe în grupurile de consoane intervocalice.
    bounds = [0]
    for (s1, e1), (s2, _e2) in zip(nuclei, nuclei[1:]):
        bounds.append(e1 + _split_cluster(w[e1:s2]))
    bounds.append(len(w))

    syllables = [Syllable(w[a:b]) for a, b in zip(bounds, bounds[1:]) if b > a]
    if final_glide:
        syllables[-1].final_i_glide = True
    return syllables


# ---------------------------------------------------------------------------
# 2. REGULI REGEX GRAFEM -> FONEM (aplicate pe silabă)
# ---------------------------------------------------------------------------
# Fiecare regulă: (regex, foneme). Se încearcă în ordine la poziția curentă;
# prima regulă care se potrivește câștigă. Lookahead/lookbehind dau contextul.
_RULES: list[tuple[re.Pattern, list[str]]] = [(re.compile(p), ph) for p, ph in [
    # --- grupuri cu „h”: che, chi, ghe, ghi ---
    (r"chi(?=[aeouăâî])", ["k", "j"]),      # chiar, chiot
    (r"ghi(?=[aeouăâî])", ["g", "j"]),      # ghiocel
    (r"ch(?=[ei])",       ["k"]),           # chema, chibrit
    (r"gh(?=[ei])",       ["g"]),           # ghete, ghid
    # --- africate: ce, ci, ge, gi (+ variante cu vocală după) ---
    (r"ci(?=[aouăâî])",   ["tS"]),          # ciorbă, ciudat (i nu se pronunță)
    (r"gi(?=[aouăâî])",   ["dZ"]),          # giuvaer
    (r"ce(?=a)",          ["tS"]),          # ceapă
    (r"ge(?=a)",          ["dZ"]),          # geam
    (r"c(?=[ei])",        ["tS"]),          # cer, cină
    (r"g(?=[ei])",        ["dZ"]),          # ger, girafă
    # --- litere cu pronunție dublă sau împrumuturi ---
    (r"x",                ["k", "s"]),
    (r"q",                ["k"]),
    (r"w",                ["w"]),
    (r"y",                ["i"]),
    (r"k",                ["k"]),
    # --- consoane specifice limbii române ---
    (r"ș",                ["S"]),
    (r"ț",                ["ts"]),
    (r"j",                ["Z"]),
    # --- semivocale în diftongi ascendenți (urmează o vocală în aceeași silabă) ---
    (r"e(?=a)",           ["e_"]),          # seară
    (r"o(?=a)",           ["o_"]),          # floare
    (r"i(?=[aăâeîou])",   ["j"]),           # iarnă, fier
    (r"u(?=[aăâeîo])",    ["w"]),           # luat, două
    # --- semivocale în diftongi descendenți (precedate de vocală) ---
    (r"(?<=[aăâeîou])i",  ["j"]),           # rai, mei, pui
    (r"(?<=[aăâeîo])u",   ["w"]),           # sau, meu, nou
    # --- vocale ---
    (r"a", ["a"]), (r"ă", ["@"]), (r"[âî]", ["1"]),
    (r"e", ["e"]), (r"i", ["i"]), (r"o", ["o"]), (r"u", ["u"]),
    # --- consoane cu corespondență directă ---
    (r"c", ["k"]), (r"g", ["g"]),
    (r"([bdfhlmnprstvz])", None),           # None = fonemul este chiar litera
]]


def syllable_to_phonemes(syl: Syllable) -> list[str]:
    text = syl.text
    glide_pos = len(text) - 1 if syl.final_i_glide and text.endswith("i") else -1

    phones: list[str] = []
    pos = 0
    while pos < len(text):
        if pos == glide_pos:                    # palatalizare: lupi -> [lupj], ochi -> [okj]
            phones.append("j")
            pos += 1
            continue
        for pattern, out in _RULES:
            m = pattern.match(text, pos)
            if m:
                phones.extend(out if out is not None else [m.group(1)])
                pos = m.end()
                break
        else:
            pos += 1                            # caracter necunoscut: ignorat
    return phones


def word_to_phonemes(word: str) -> list[list[str]]:
    """Întoarce fonemele grupate pe silabe (utile pentru debug și raport)."""
    out: list[list[str]] = []
    for part in re.split(r"[-'’]", word.lower()):
        part = re.sub(rf"[^{VOWELS}{CONSONANTS}]", "", part.replace("ş", "ș").replace("ţ", "ț"))
        out.extend(syllable_to_phonemes(s) for s in syllabify(part))
    return out


# Durata medie a fiecărui fonem (secunde, la viteză 1.0) și amplitudinea
# mișcării (1 = articulare completă; vocalele reduse deschid gura mai puțin).
PHONEME_DURATION = {
    "a": 0.115, "e": 0.105, "i": 0.095, "o": 0.110, "u": 0.100, "@": 0.075, "1": 0.085,
    "j": 0.045, "w": 0.050, "e_": 0.050, "o_": 0.050,
    "p": 0.070, "b": 0.065, "m": 0.070, "f": 0.080, "v": 0.070,
    "t": 0.060, "d": 0.055, "k": 0.065, "g": 0.060, "n": 0.060,
    "l": 0.055, "r": 0.050, "s": 0.085, "z": 0.075, "h": 0.060,
    "S": 0.085, "Z": 0.080, "ts": 0.085, "tS": 0.090, "dZ": 0.085,
}
PHONEME_AMPLITUDE = {"@": 0.6, "1": 0.65, "j": 0.5, "w": 0.6, "e_": 0.55, "o_": 0.6}
