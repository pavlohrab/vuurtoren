"""``POST /translate``: engine mocked (runs in CI without the model) + real-model tests."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from httpx import Response

from vuurtoren_nlp import translate as mt
from vuurtoren_nlp.align import AttentionResult, agrees, align_word
from vuurtoren_nlp.app import app

client = TestClient(app)


class FakeEngine:
    """Upper-cases the text; records the batches it was given."""

    def __init__(self) -> None:
        self.batches: list[list[str]] = []

    def translate(self, texts: list[str]) -> list[str]:
        self.batches.append(texts)
        return [t.upper() for t in texts]


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeEngine]:
    engine = FakeEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: engine)
    yield engine


def post(texts: list[str], **extra: object) -> Response:
    return client.post("/translate", json={"source": "nl", "target": "en", "texts": texts, **extra})


def test_translate_pairs_in_order(fake: FakeEngine) -> None:
    r = post(["Ik bel op.", "Goedemorgen"], context=True)
    assert r.status_code == 200
    assert r.json() == [
        {"text": "Ik bel op.", "translation": "IK BEL OP."},
        {"text": "Goedemorgen", "translation": "GOEDEMORGEN"},
    ]
    assert fake.batches == [["Ik bel op.", "Goedemorgen"]]  # one batched call


def test_translate_empty_list(fake: FakeEngine) -> None:
    assert post([]).json() == []


def test_unsupported_pair_is_422(fake: FakeEngine) -> None:
    r = client.post("/translate", json={"source": "en", "target": "nl", "texts": ["a"]})
    assert r.status_code == 422


def test_limits(fake: FakeEngine) -> None:
    assert post(["x" * 2001]).status_code == 422
    assert post(["a"] * 65).status_code == 422
    # 11 x 2000 = 22,000 > 20,000 total
    assert post(["x" * 2000] * 11).status_code == 413
    assert post(["x" * 2000] * 10).status_code == 200
    assert len(fake.batches) == 1


def test_missing_model_gives_503_with_guidance(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("VUURTOREN_MT_DIR", str(tmp_path))
    monkeypatch.setattr(mt, "_engine", None)
    r = post(["Hallo"])
    assert r.status_code == 503
    assert "fetch_mt_model.py" in r.json()["detail"]


@pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES),
    reason="MT model not fetched (run scripts/fetch_mt_model.py)",
)
def test_real_model_translates_dutch() -> None:
    r = post(["Ik bel mijn zus vanavond op.", "  ", "De fiets staat in de schuur."])
    assert r.status_code == 200
    out = [x["translation"].lower() for x in r.json()]
    assert "sister" in out[0]
    assert out[1] == ""
    assert "bike" in out[2] or "bicycle" in out[2]


# Pavlo's two sentences of the Vuurtoren article: the only test-set sentences allowed in tests.
# He saw the first loop and the second come back empty (the AMD OpenMP limit, fixed in 0.4.6).
PAVLO_SENTENCES = (
    "Op deze toren werd in de oudheid hout verbrand (vandaar de naam 'vuurtoren') en het "
    "bouwwerk deed voornamelijk dienst als dagmerk: de opstijgende rook vergrootte de "
    "zichtbaarheid van het baken.",
    "Na een bestaan van ongeveer 1600 jaar is deze toren - die voorbeeld is geweest van alle "
    "andere - verdwenen.",
)


def _loops(text: str, n: int = 4, times: int = 3) -> bool:
    """True when some run of ``n`` words occurs ``times`` times or more."""
    words = re.findall(r"\w+", text.lower())
    runs = Counter(tuple(words[i : i + n]) for i in range(len(words) - n + 1))
    return any(c >= times for c in runs.values())


def test_loops_finds_a_repeated_run() -> None:
    assert _loops("The tower burned wood and the smoke rose and the smoke rose and the smoke rose.")
    assert not _loops("The smoke rose, and the smoke rose again.")


@pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES),
    reason="MT model not fetched (run scripts/fetch_mt_model.py)",
)
def test_real_model_first_sentence_does_not_loop() -> None:
    r = post([PAVLO_SENTENCES[0]])
    assert r.status_code == 200
    en = r.json()[0]["translation"]
    assert en.strip()
    assert not _loops(en), en


@pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES),
    reason="MT model not fetched (run scripts/fetch_mt_model.py)",
)
def test_real_model_second_sentence_is_plausible() -> None:
    nl = PAVLO_SENTENCES[1]
    en = mt.clean_output(mt.get_engine().translate([mt.clean_source(nl)])[0])
    assert en.strip()
    assert mt.plausible(nl, en), en


# --- /translate/align ----------------------------------------------------------------------


class FakeAttentionEngine(FakeEngine):
    """Word-by-word "translation": each source word maps to its upper-cased self."""

    def __init__(self) -> None:
        super().__init__()
        self.forced: list[list[tuple[str, str]]] = []

    def translate_attention(self, texts: list[str]) -> list[AttentionResult]:
        self.batches.append(texts)
        out = []
        for text in texts:
            src = ["▁" + w for w in text.split()]
            tgt = ["▁" + w.upper() for w in text.split()]
            att = [[1.0 if s == t else 0.0 for s in range(len(src) + 1)] for t in range(len(tgt))]
            out.append(AttentionResult(text.upper(), src, tgt, att))
        return out

    def force_attention(self, texts: list[str], targets: list[str]) -> list[AttentionResult]:
        """Word by word: each source word attends to the target word in its place."""
        self.forced.append(list(zip(texts, targets, strict=True)))
        out = []
        for text, target in zip(texts, targets, strict=True):
            src = ["▁" + w for w in text.split()]
            tgt = ["▁" + w for w in target.split()]
            att = [[1.0 if s == t else 0.0 for s in range(len(src) + 1)] for t in range(len(tgt))]
            out.append(AttentionResult(target, src, tgt, att))
        return out


@pytest.fixture
def fake_align(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeAttentionEngine]:
    engine = FakeAttentionEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: engine)
    mt.reset_engine()
    yield engine
    mt.reset_engine()


def test_align_endpoint(fake_align: FakeAttentionEngine) -> None:
    res = client.post(
        "/translate/align",
        json={
            "source": "nl",
            "target": "en",
            "items": [{"text": "Hij stond woordeloos te kijken", "spans": [[10, 20], [0, 3]]}],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body[0]["translation"] == "HIJ STOND WOORDELOOS TE KIJKEN"
    first, second = body[0]["words"]
    # an English word identical to the Dutch one counts as left untranslated
    assert (first["start"], first["end"], first["text"]) == (10, 20, None)
    assert second["text"] is None
    # the sentence and each word were translated once
    assert fake_align.batches == [["Hij stond woordeloos te kijken", "woordeloos", "Hij"]]


def test_align_given_english_uses_forced_decoding(fake_align: FakeAttentionEngine) -> None:
    text = "Hij stond woordeloos te kijken"
    english = "He stood speechless to watch"
    item = {"text": text, "spans": [[10, 20]], "translation": f" {english} "}
    res = client.post("/translate/align", json={"source": "nl", "target": "en", "items": [item]})
    assert res.status_code == 200, res.text
    (out,) = res.json()
    assert out["translation"] == english
    assert out["source"] == "given"
    assert out["words"][0]["text"] == "speechless"
    assert fake_align.forced == [[(text, english)]]
    # the model's own translation of the sentence is not needed; the word alone still is
    assert fake_align.batches == [["woordeloos"]]

    item = {"text": text, "spans": [[10, 20]]}
    res = client.post("/translate/align", json={"source": "nl", "target": "en", "items": [item]})
    (out,) = res.json()
    assert out["source"] == "mt"
    assert out["translation"] == "HIJ STOND WOORDELOOS TE KIJKEN"


@pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES),
    reason="MT model not fetched (run scripts/fetch_mt_model.py)",
)
def test_real_model_reads_word_meanings_from_a_given_english() -> None:
    mt.reset_engine()
    text = "Hij stond woordeloos naar de zee te kijken."
    english = "He stood speechless, gazing at the ocean."
    (own,) = mt.align_texts("nl", "en", [(text, [(10, 20), (28, 31)])])
    (given,) = mt.align_texts("nl", "en", [(text, [(10, 20), (28, 31)])], [english])
    assert own["source"] == "mt"
    assert "speechless" not in own["translation"]
    assert given["source"] == "given"
    assert given["translation"] == english
    assert [w["text"] for w in given["words"]] == ["speechless", "ocean"]


def test_align_limit_counts_translations(fake_align: FakeAttentionEngine) -> None:
    # 10 x (1,000 + 1,001) = 20,010 > 20,000; the texts alone are 10,000
    items = [{"text": "x" * 1000, "spans": [], "translation": "y" * 1001}] * 10
    body = {"source": "nl", "target": "en", "items": items}
    assert client.post("/translate/align", json=body).status_code == 413
    items = [{"text": "x" * 1000, "spans": [], "translation": "y" * 1000}] * 10
    body = {"source": "nl", "target": "en", "items": items}
    assert client.post("/translate/align", json=body).status_code == 200


def test_align_limits(fake_align: FakeAttentionEngine) -> None:
    body = {"source": "nl", "target": "en", "items": [{"text": "x", "spans": [[0, 1]] * 201}]}
    assert client.post("/translate/align", json=body).status_code == 422


def test_align_word_reads_attention() -> None:
    # He was looking at the sea wordless . <- Hij stond woordeloos naar de zee te kijken .
    src = ["▁Hij", "▁stond", "▁woord", "eloos", "▁naar", "▁de", "▁zee", "▁te", "▁kijken", "."]
    tgt = ["▁He", "▁was", "▁looking", "▁at", "▁the", "▁sea", "▁word", "less", "."]
    argmax = [0, 1, 2, 4, 5, 6, 2, 3, 9]  # "looking" wrongly attends to "woord"
    att = [[0.9 if s == a else 0.01 for s in range(len(src) + 1)] for a in argmax]
    res = AttentionResult("He was looking at the sea wordless.", src, tgt, att)
    sentence = "Hij stond woordeloos naar de zee te kijken."
    found = align_word(res, sentence, 10, 20)
    assert found is not None
    # two runs ("looking", "wordless"): the one with more attention mass wins
    assert found.text == "wordless"
    assert agrees("wordless", "Wordless")
    assert not agrees("looking", "wordless")
    assert align_word(res, sentence, 0, 3) is not None
    assert align_word(res, "two words", 0, 3) is None  # word groups do not match the sentence


# --- decoding options ----------------------------------------------------------------------


class _Piece:
    """A SentencePiece stand-in: words are the pieces."""

    def encode(self, text: str, out_type: type = str) -> list[str]:
        return ["▁" + w for w in text.split()]

    def decode(self, pieces: list[str]) -> str:
        return " ".join(p.lstrip("▁") for p in pieces)


class _Result:
    def __init__(self, hypothesis: list[str]) -> None:
        self.hypotheses = [hypothesis]
        self.attention = [[[1.0] for _ in hypothesis]]


class _Model:
    """Records the keyword arguments of each ``translate_batch`` call."""

    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    def translate_batch(self, batch: list[list[str]], **kwargs: object) -> list[_Result]:
        self.calls.append(kwargs)
        prefixes = kwargs.get("target_prefix")
        if isinstance(prefixes, list):
            return [_Result(list(p)) for p in prefixes]
        return [_Result(["▁A"]) for _ in batch]


def _engine() -> tuple[mt.MtEngine, _Model]:
    import threading

    engine = object.__new__(mt.MtEngine)
    model = _Model()
    engine._src = _Piece()
    engine._tgt = _Piece()
    engine._model = model
    engine._lock = threading.Lock()
    engine._eos = ["</s>"]
    return engine, model


_DECODE_KEYS = ("beam_size", "length_penalty", "repetition_penalty", "no_repeat_ngram_size")


def test_options_reach_translate_batch() -> None:
    engine, model = _engine()
    options = mt.DecodeOptions(
        beam_size=8, repetition_penalty=1.2, no_repeat_ngram_size=3, length_penalty=1.2
    )
    engine.translate_attention(["a"], options)
    assert {k: model.calls[0][k] for k in _DECODE_KEYS} == {
        "beam_size": 8,
        "length_penalty": 1.2,
        "repetition_penalty": 1.2,
        "no_repeat_ngram_size": 3,
    }


def test_default_is_todays_decoding() -> None:
    engine, model = _engine()
    engine.translate_attention(["a"])
    assert {k: model.calls[0][k] for k in _DECODE_KEYS} == {
        "beam_size": 4,
        "length_penalty": 1.0,
        "repetition_penalty": 1.0,
        "no_repeat_ngram_size": 0,
    }


def test_forced_decoding_ignores_options() -> None:
    engine, model = _engine()
    engine.force_attention(["a b"], ["A B"])
    assert model.calls[0]["beam_size"] == 1
    assert "repetition_penalty" not in model.calls[0]
    assert "no_repeat_ngram_size" not in model.calls[0]
    assert "length_penalty" not in model.calls[0]


def test_pieces_match_encode() -> None:
    """``translate_pieces`` of ``encode`` gives what ``translate_attention`` gives."""
    engine, model = _engine()
    assert engine.encode(" Hij stond ") == ["▁Hij", "▁stond"]
    options = mt.DecodeOptions(beam_size=6)
    by_text = engine.translate_attention(["Hij stond"], options)
    by_pieces = engine.translate_pieces([engine.encode("Hij stond")], options)
    assert by_pieces == by_text
    assert model.calls[0] == model.calls[1]
