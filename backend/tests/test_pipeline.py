"""Teste automate: rulează cu `pytest` din folderul backend."""
import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.phonemes.ro import syllabify, word_to_phonemes
from app.segmenter import SentenceSegmenter
from app.textnorm import normalize, number_to_words_ro
from app.visemes import VISEME_BLENDSHAPES, build_timeline, rescale


# --- despărțirea în silabe -------------------------------------------------
@pytest.mark.parametrize("word, expected", [
    ("bunătate", "bu-nă-ta-te"),
    ("calculator", "cal-cu-la-tor"),
    ("floare", "floa-re"),
    ("astru", "as-tru"),        # VC-CCV
    ("acru", "a-cru"),          # muta cum liquida
    ("punctul", "punc-tul"),    # excepție VCC-CV
    ("familie", "fa-mi-li-e"),  # hiat final
    ("iarnă", "iar-nă"),
    ("lupi", "lupi"),           # „i” final asilabic
])
def test_syllabify(word, expected):
    assert "-".join(s.text for s in syllabify(word)) == expected


# --- reguli RegEx grafem -> fonem ----------------------------------------
@pytest.mark.parametrize("word, phones", [
    ("ciorbă", ["tS", "o", "r", "b", "@"]),
    ("cer", ["tS", "e", "r"]),
    ("chiar", ["k", "j", "a", "r"]),
    ("ghete", ["g", "e", "t", "e"]),
    ("geam", ["dZ", "a", "m"]),
    ("seară", ["s", "e_", "a", "r", "@"]),
    ("ochi", ["o", "k", "j"]),
    ("țară", ["ts", "a", "r", "@"]),
    ("fiară", ["f", "j", "a", "r", "@"]),
])
def test_ro_g2p(word, phones):
    assert [p for syl in word_to_phonemes(word) for p in syl] == phones


# --- normalizare --------------------------------------------------------
def test_numbers_ro():
    assert number_to_words_ro(21) == "douăzeci și unu"
    assert number_to_words_ro(2000) == "două mii"
    assert number_to_words_ro(25000) == "douăzeci și cinci de mii"
    assert number_to_words_ro(105) == "o sută cinci"


def test_normalize_removes_markdown_and_emoji():
    assert normalize("**Salut** 🙂, am 3 mere!", "ro") == "Salut, am trei mere!"


# --- timeline ------------------------------------------------------------
def test_timeline_is_continuous_and_mapped():
    tl = build_timeline("Bună ziua, mă bucur să te văd.", "ro")
    assert tl.visemes[0]["v"] == "MBP"                     # „B” din „Bună”
    for a, b in zip(tl.visemes, tl.visemes[1:]):
        assert abs(a["t"] + a["d"] - b["t"]) < 1e-3          # fără goluri
        assert a["v"] != b["v"]                              # identice unite
    assert all(e["v"] in VISEME_BLENDSHAPES for e in tl.visemes)
    assert [w["text"] for w in tl.words][:2] == ["Bună", "ziua"]


def test_rate_and_rescale():
    slow = build_timeline("Grafică pe calculator", "ro", rate=1.0)
    fast = build_timeline("Grafică pe calculator", "ro", rate=2.0)
    # aproape jumătate (fonemele foarte scurte sunt limitate la MIN_EVENT)
    assert slow.duration / 2 <= fast.duration < slow.duration * 0.6
    rescale(slow, 3.0)
    assert slow.visemes[-1]["t"] + slow.visemes[-1]["d"] == pytest.approx(3.0, abs=0.01)


def test_english_timeline():
    tl = build_timeline("Hello world, my name is Bob.", "en")
    kinds = {e["v"] for e in tl.visemes}
    assert {"MBP", "WOO", "AA", "EE"} <= kinds


# --- segmentare ---------------------------------------------------------
def test_segmenter_streaming():
    seg = SentenceSegmenter()
    out = []
    for tok in ["Bună", " ziua", "! Sunt", " dr.", " Avatar", " și", " vorbesc", ". Gata"]:
        out += seg.feed(tok)
    out += seg.flush()
    assert out == ["Bună ziua!", "Sunt dr. Avatar și vorbesc.", "Gata"]


def test_segmenter_first_clause():
    # prima bucată se oprește la virgulă; următoarele doar la sfârșit de propoziție
    seg = SentenceSegmenter()
    out = []
    for tok in ["Un blendshape", " este o deformare,", " adică o formă,", " a feței.", " Gata"]:
        out += seg.feed(tok)
    out += seg.flush()
    assert out == ["Un blendshape este o deformare,", "adică o formă, a feței.", "Gata"]


# --- API end-to-end (mod demo, fără Ollama) -----------------------------
def test_chat_demo_stream():
    client = TestClient(app)
    with client.stream("POST", "/api/chat", json={"message": "Salut", "demo": True}) as r:
        events = [json.loads(line) for line in r.iter_lines() if line]
    types = [e["type"] for e in events]
    assert types[0] == "start" and types[-1] == "done"
    assert "token" in types and "llm_done" in types
    utts = [e for e in events if e["type"] == "utterance"]
    assert len(utts) >= 2
    assert [u["index"] for u in utts] == sorted(u["index"] for u in utts)
    # prima propoziție este gata înainte ca LLM-ul să termine generarea
    assert types.index("utterance") < types.index("llm_done")


def test_speak_and_config():
    client = TestClient(app)
    r = client.post("/api/speak", json={"text": "Mama are mere.", "lang": "ro"})
    assert r.status_code == 200 and r.json()["visemes"]
    cfg = client.get("/api/config").json()
    assert "AA" in cfg["visemes"]
