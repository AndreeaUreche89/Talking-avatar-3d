"""
Segmentarea fluxului de tokeni în propoziții („utterances”).

LLM-ul trimite tokeni (fragmente de cuvânt). Nu putem anima fiecare token
separat, dar nici nu vrem să așteptăm tot răspunsul. Compromisul: imediat ce
o PROPOZIȚIE este completă, o trimitem la TTS + viseme, în timp ce LLM-ul
continuă să genereze restul. Astfel avatarul începe să vorbească după prima
propoziție, nu după tot paragraful (latența percepută scade de câteva ori).

Prima bucată e tratată special: pe CPU modelul scrie ~6 tokeni/s, iar o primă
propoziție lungă înseamnă ~10 s de tăcere. De aceea prima bucată se oprește
deja la prima virgulă (după cel puțin `first_clause_chars` caractere). Nu apar
pauze după ea, pentru că textul se generează mai repede decât e rostit.
"""
from __future__ import annotations

import re

# Sfârșit de propoziție: . ! ? … (eventual urmate de ghilimele/paranteză) + spațiu
_RE_SENTENCE_END = re.compile(r"[.!?…]+[\"”»)\]]*(?=\s)|\n+")
# Punct de rupere secundar pentru propoziții foarte lungi
_RE_CLAUSE_END = re.compile(r"[,;:](?=\s)")

_ABBREVIATIONS = {
    "dl", "dna", "dra", "dr", "prof", "ing", "etc", "ex", "nr", "pag", "str", "sf", "st",
    "mr", "mrs", "ms", "vs", "e.g", "i.e", "approx", "cca",
}


class SentenceSegmenter:
    def __init__(self, max_chars: int = 160, min_chars: int = 8, first_clause_chars: int = 20):
        self.buffer = ""
        self.max_chars = max_chars
        self.min_chars = min_chars
        self.first_clause_chars = first_clause_chars
        self.first = True             # încă n-am trimis nicio bucată

    def _is_abbreviation(self, end: int) -> bool:
        m = re.search(r"([\w.]+)\.$", self.buffer[:end])
        return bool(m and m.group(1).lower() in _ABBREVIATIONS)

    def feed(self, token: str) -> list[str]:
        """Adaugă un token și întoarce propozițiile care s-au completat."""
        self.buffer += token
        out: list[str] = []
        while True:
            cut = None
            for m in _RE_SENTENCE_END.finditer(self.buffer):
                if m.group().startswith(".") and self._is_abbreviation(m.end()):
                    continue
                if len(self.buffer[: m.end()].strip()) >= self.min_chars:
                    cut = m.end()
                    break
            if cut is None and self.first:
                # prima bucată: ne oprim la prima virgulă, dacă e destul de departe
                cut = next((m.end() for m in _RE_CLAUSE_END.finditer(self.buffer)
                            if len(self.buffer[: m.end()].strip()) >= self.first_clause_chars), None)
            if cut is None and len(self.buffer) > self.max_chars:
                clauses = [m.end() for m in _RE_CLAUSE_END.finditer(self.buffer)]
                cut = clauses[-1] if clauses else None
            if cut is None:
                break
            sentence = self.buffer[:cut].strip()
            self.buffer = self.buffer[cut:]
            if sentence:
                out.append(sentence)
                self.first = False
        return out

    def flush(self) -> list[str]:
        rest = self.buffer.strip()
        self.buffer = ""
        return [rest] if rest else []
