"""Every route's shape: one table of the 33 routes, the token cases, an OpenAPI snapshot.

The tests reach the app only through ``app`` and through modules the handlers call into
(``packs``, ``translate``, ``extract_url``, ``CourseOcr`` ...), never through names inside
``vuurtoren_nlp.app``, so they hold while the handlers move into routers.

Heavy data is replaced by small fixtures (the Kaikki mini dictionary, a four-line sentence DB) or
absent on purpose, so the 503 shapes are pinned too. Regenerate the snapshot after a deliberate
API change with ``UPDATE_API_SNAPSHOT=1 uv run pytest tests/test_api_shapes.py``.
"""

from __future__ import annotations

import importlib
import importlib.util
import io
import json
import math
import os
import struct
import types
import wave
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from PIL import Image
from reportlab.pdfgen import canvas

from vuurtoren_nlp import extract_url, listen, packs, rapid, speech, syntaxdot_get
from vuurtoren_nlp import translate as mt
from vuurtoren_nlp.align import AttentionResult
from vuurtoren_nlp.analyzer import analyzer_version
from vuurtoren_nlp.app import app
from vuurtoren_nlp.course import CourseOcr
from vuurtoren_nlp.dictionary import build_dictionary
from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.scan_read import RapidReader
from vuurtoren_nlp.sentences import build_sentence_db

FIXTURES = Path(__file__).parent / "fixtures"
SNAPSHOT = FIXTURES / "openapi-shapes.json"
VOICE = os.environ.get(
    "VUURTOREN_TEST_TTS_DIR", "/tmp/claude-1000/ttspack/tts-nl"
)  # as test_speech
TOKEN = "s3cret"
TOKEN_HEADER = "x-vuurtoren-token"

SENTENCE_PAIRS = [
    (1, "Het huis is groot.", "The house is big."),
    (2, "Wij wonen in een klein huis.", "We live in a small house."),
    (3, "Ik blijf thuis omdat het regent.", "I stay home because it rains."),
    (4, "Zij heeft de brief gisteren gelezen.", "She read the letter yesterday."),
]


# ------------------------------------------------------------------------------ test data


@pytest.fixture(scope="module")
def dictionary_db(tmp_path_factory: pytest.TempPathFactory) -> Path:
    path = tmp_path_factory.mktemp("shapes-dict") / "dictionary-nl.sqlite"
    source = path.with_name("kaikki.jsonl")
    source.write_text(
        "".join((FIXTURES / f"kaikki-{n}.jsonl").read_text() for n in ("mini", "entry", "forms"))
    )
    build_dictionary(source, path)
    return path


@pytest.fixture(scope="module")
def sentence_db(tmp_path_factory: pytest.TempPathFactory) -> Path:
    from vuurtoren_nlp.pipeline import analyze_texts

    path = tmp_path_factory.mktemp("shapes-sent") / "sentences-nl.sqlite"
    build_sentence_db(SENTENCE_PAIRS, lambda texts: analyze_texts("nl", texts), path)
    return path


def _drop_caches() -> None:
    """Forget the cached dictionary and similarity service, wherever the handlers keep them."""
    for module_name in ("vuurtoren_nlp.app", "vuurtoren_nlp.routes.text"):
        try:
            module = importlib.import_module(module_name)
        except ModuleNotFoundError:
            continue
        for name in ("_dictionary", "_similar_service"):
            fn = getattr(module, name, None)
            if fn is not None and hasattr(fn, "cache_clear"):
                fn.cache_clear()


@pytest.fixture
def empty_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """No data at all: every data pack is missing, nothing is fetched, no token."""
    monkeypatch.delenv("VUURTOREN_NLP_TOKEN", raising=False)
    for var in (
        "VUURTOREN_PACKS_URL",
        "VUURTOREN_PACKS_DIR",
        "VUURTOREN_PACKS_TOKEN",
    ):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("VUURTOREN_PACKS", "off")
    monkeypatch.setenv("VUURTOREN_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("VUURTOREN_DICT_PATH", str(tmp_path / "none-dict.sqlite"))
    monkeypatch.setenv("VUURTOREN_SENTENCES_PATH", str(tmp_path / "none-sent.sqlite"))
    monkeypatch.setenv("VUURTOREN_GRAMMAR_CACHE_PATH", str(tmp_path / "grammar-cache.sqlite"))
    monkeypatch.setenv("VUURTOREN_MT_DIR", str(tmp_path / "none-mt"))
    monkeypatch.setenv("VUURTOREN_ASR_DIR", str(tmp_path / "none-asr"))
    monkeypatch.setattr(listen, "_rec", None)
    monkeypatch.setenv("VUURTOREN_TTS_DIR", str(tmp_path / "none-tts"))
    monkeypatch.setenv("VUURTOREN_AUDIO_DIR", str(tmp_path / "none-audio"))
    monkeypatch.setattr(mt, "_engine", None)
    monkeypatch.setattr(speech, "_voice", None)
    _drop_caches()
    yield tmp_path
    _drop_caches()
    mt.reset_engine()


@pytest.fixture
def data_env(
    empty_env: Path, dictionary_db: Path, sentence_db: Path, monkeypatch: pytest.MonkeyPatch
) -> Path:
    monkeypatch.setenv("VUURTOREN_DICT_PATH", str(dictionary_db))
    monkeypatch.setenv("VUURTOREN_SENTENCES_PATH", str(sentence_db))
    _drop_caches()
    return empty_env


class FakeEngine:
    """Upper-cases the text; the attention is the identity (see test_translate)."""

    def translate(self, texts: list[str]) -> list[str]:
        return [t.upper() for t in texts]

    def translate_attention(self, texts: list[str]) -> list[AttentionResult]:
        out = []
        for text in texts:
            src = ["▁" + w for w in text.split()]
            tgt = ["▁" + w.upper() for w in text.split()]
            att = [[1.0 if s == t else 0.0 for s in range(len(src) + 1)] for t in range(len(tgt))]
            out.append(AttentionResult(text.upper(), src, tgt, att))
        return out

    def force_attention(self, texts: list[str], targets: list[str]) -> list[AttentionResult]:
        out = []
        for text, target in zip(texts, targets, strict=True):
            src = ["▁" + w for w in text.split()]
            tgt = ["▁" + w for w in target.split()]
            att = [[1.0 if s == t else 0.0 for s in range(len(src) + 1)] for t in range(len(tgt))]
            out.append(AttentionResult(target, src, tgt, att))
        return out


@pytest.fixture
def fake_mt(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeEngine]:
    engine = FakeEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: engine)
    mt.reset_engine()
    yield engine
    mt.reset_engine()


@pytest.fixture
def offline_fetch(monkeypatch: pytest.MonkeyPatch) -> None:
    """``/extract/url`` with a mocked DNS and one mocked article page."""
    import ipaddress

    article = (
        "<html><head><title>Een mooi artikel</title></head><body><article>"
        "<p>Dit is de eerste alinea van het artikel. "
        "Ze bevat genoeg tekst om als inhoud te gelden.</p>"
        "<p>De tweede alinea gaat verder over fietsen en huizen in Nederland, "
        "een land met veel water.</p>"
        "</article></body></html>"
    )

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=article, headers={"content-type": "text/html"})

    monkeypatch.setattr(
        extract_url, "resolve_host", lambda h, p: [ipaddress.ip_address("93.184.216.34")]
    )
    monkeypatch.setattr(extract_url, "transport_factory", lambda: httpx.MockTransport(handler))


@pytest.fixture
def fake_course(monkeypatch: pytest.MonkeyPatch) -> None:
    """The course OCR job store answers without starting an engine (class-level patches, so the
    one module-level instance, wherever it lives, is covered)."""
    job = types.SimpleNamespace(id="job-1", total=2)
    monkeypatch.setattr(CourseOcr, "start", lambda self, data, lang: job)
    monkeypatch.setattr(CourseOcr, "preview", lambda self, job_id, n: b"RIFFfakeWEBP")
    monkeypatch.setattr(CourseOcr, "cancel", lambda self, job_id: None)


# --------------------------------------------------------------------------- request bits


def api_routes() -> list[APIRoute]:
    """Every route of the app, whether declared on it or on an included router."""

    def walk(routes: list[Any]) -> list[APIRoute]:
        found: list[APIRoute] = []
        for r in routes:
            if isinstance(r, APIRoute):
                found.append(r)
            # FastAPI 0.16x lists an included router as one object, not its routes; its own
            # routes are on original_router (no prefix is used, so the paths are the final ones).
            elif hasattr(r, "original_router"):
                found += walk(r.original_router.routes)
        return found

    return walk(app.routes)


def png(size: tuple[int, int] = (60, 40)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, "white").save(buf, format="PNG")
    return buf.getvalue()


def pdf() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    c.setTitle("Testdocument")
    c.drawString(50, 800, "Het was een mooie dag in de stad en de zon scheen.")
    c.drawString(50, 784, "De tweede regel vertelt over de fiets van de buurman.")
    c.showPage()
    c.save()
    return buf.getvalue()


def wav() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(struct.pack("<8000h", *(int(8000 * math.sin(i / 5)) for i in range(8000))))
    return buf.getvalue()


def tiff() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buf, format="TIFF")
    return buf.getvalue()


def upload(name: str, data: bytes, mime: str) -> dict[str, Any]:
    return {"files": {"file": (name, data, mime)}}


def keys(*names: str) -> Callable[[Any], None]:
    def check(body: Any) -> None:
        assert isinstance(body, dict)
        assert set(names) <= set(body), f"{sorted(names)} not in {sorted(body)}"

    return check


def detail(fragment: str) -> Callable[[Any], None]:
    def check(body: Any) -> None:
        assert fragment in body["detail"], body

    return check


# ----------------------------------------------------------------------------- the table


@dataclass
class Case:
    id: str
    method: str
    path: str
    status: int
    request: dict[str, Any] = field(default_factory=dict)
    check: Callable[[Any], None] | None = None
    content_type: str | None = None  # for answers that are not JSON
    env: str = "empty"  # "empty" or "data"
    uses: tuple[str, ...] = ()  # extra fixtures: fake_mt, fake_course, offline_fetch, ...
    needs: str | None = None  # an optional dependency: the case is skipped without it


def _analysis(body: Any) -> None:
    assert body[0]["analyzerVersion"] == analyzer_version()
    assert any(t["lemma"] == "huis" for t in body[0]["tokens"])


def _terms(body: Any) -> None:
    assert body[0]["key"] == "fiets"


_SCAN_PAGE = {
    "n": 1,
    "width": 1000,
    "height": 1400,
    "words": [
        {
            "text": "huis",
            "conf": 0.9,
            **{"x": 0.1, "y": 0.1, "w": 0.1, "h": 0.02},
            **{"block": 0, "line": 0},
        }
    ],
}
_BLANK_PAGE = {"n": 1, "width": 10, "height": 10, "words": []}


def _ocr_text(body: Any) -> None:
    """Words read on the phone come back as today's OcrResult, with no page image."""
    assert body["text"] == "huis", body
    assert body["review"]["pages"][0]["image"] == "", body


def _ocr_page(body: Any) -> None:
    """The page's words as the engine read them, at the hint's size; no image. No regions: the
    layout detector is off."""
    assert set(body) == {"n", "width", "height", "words", "engine", "regions", "layout"}, body
    assert (body["regions"], body["layout"]) == ([], None)
    assert body["engine"] == "fake"
    assert (body["width"], body["height"]) == (1000, 1400)
    assert body["words"][0]["text"] == "huis"


def _no_review(body: Any) -> None:
    assert "review" not in body, body


def _gloss(body: Any) -> None:
    entry = body["fiets"][0]
    assert entry["glosses"]
    assert "compound" not in entry and "parts" not in entry  # response_model_exclude_unset
    assert body["zzzz"] == []


def _entry(body: Any) -> None:
    assert body["word"] == "doen"
    assert {"pos", "glosses"} <= set(body["entries"][0])


def _forms(body: Any) -> None:
    assert set(body) == {"huis"}
    assert None not in body["huis"].values()  # response_model_exclude_none


def _sentences(body: Any) -> None:
    first = body["huis"][0]
    assert {"text", "translation", "source", "target"} <= set(first)
    assert body["xyzzy"] == []


def _grammar(body: Any) -> None:
    assert isinstance(body, list) and isinstance(body[0], list)


def _grammar_examples(body: Any) -> None:
    assert isinstance(body, list)
    for ex in body:
        assert {"text", "translation"} <= set(ex)


def _pack_state(body: Any) -> None:
    assert {"started", "mode", "busy", "items"} <= set(body)


def _health(body: Any) -> None:
    assert body["status"] == "ok"
    assert {"version", "analyzerVersion", "data", "packs"} <= set(body)


CASES: list[Case] = [
    # ---- admin / health / packs (group A)
    Case("health", "GET", "/health", 200, check=_health),
    Case("packs-status", "GET", "/admin/packs", 200, check=keys("mode", "busy", "items")),
    Case("packs-update", "POST", "/admin/packs", 200, uses=("no_pack_work",), check=_pack_state),
    Case(
        "pack-install",
        "POST",
        "/admin/packs/asr-nl",
        200,
        uses=("no_pack_work",),
        check=_pack_state,
    ),
    Case(
        "pack-install-unknown", "POST", "/admin/packs/dictionary-nl", 404, check=detail("No pack")
    ),
    Case("pack-install-no-runtime", "POST", "/admin/packs/asr-nl", 503, uses=("no_runtime",)),
    Case("syntaxdot-status", "GET", "/admin/syntaxdot", 200, check=keys("supported", "installed")),
    Case(
        "syntaxdot-install",
        "POST",
        "/admin/syntaxdot",
        200,
        uses=("no_syntaxdot_download",),
        check=keys("started", "supported", "installed"),
    ),
    Case(
        "phone-pack-missing",
        "GET",
        "/packs/dictionary-nl-9.9.9.tar.gz",
        404,
        check=detail("no copy"),
    ),
    Case(
        "phone-pack",
        "GET",
        "/packs/dictionary-nl-9.9.9.tar.gz",
        200,
        uses=("phone_archive",),
        content_type="application/gzip",
    ),
    # ---- speech / audio (group S)
    Case(
        "audio-missing",
        "GET",
        "/audio/female/word-0123456789abcdef.mp3",
        404,
        check=detail("No such clip"),
    ),
    Case(
        "audio",
        "GET",
        "/audio/female/word-0123456789abcdef.mp3",
        200,
        uses=("audio_clip",),
        content_type="audio/mpeg",
    ),
    Case(
        "speech",
        "GET",
        "/speech",
        200,
        request={"params": {"text": "de fiets", "rate": 1}},
        content_type="audio/wav",
        uses=("tts_voice",),
        needs="voice",
    ),
    Case("speech-no-voice", "GET", "/speech", 503, request={"params": {"text": "de fiets"}}),
    Case("speech-empty-text", "GET", "/speech", 422, request={"params": {"text": "   "}}),
    Case("speech-no-text", "GET", "/speech", 422),
    Case("listen-no-model", "POST", "/listen", 503, request={"content": wav()}),
    Case("listen-too-long", "POST", "/listen", 413, request={"content": b"x" * 4_000_001}),
    # ---- text / lexicon (group T)
    Case(
        "analyze-text",
        "POST",
        "/analyze/text",
        200,
        request={"json": {"lang": "nl", "texts": ["Het huis is groot."]}},
        check=_analysis,
    ),
    Case(
        "analyze-text-lang",
        "POST",
        "/analyze/text",
        422,
        request={"json": {"lang": "xx", "texts": ["a"]}},
    ),
    Case(
        "detect-too-large",
        "POST",
        "/detect",
        413,
        request={"json": {"texts": ["x" * 100_000] * 21}},
    ),
    Case(
        "analyze-terms",
        "POST",
        "/analyze/terms",
        200,
        request={"json": {"lang": "nl", "texts": ["de fiets"]}},
        check=_terms,
    ),
    Case(
        "detect",
        "POST",
        "/detect",
        200,
        request={"json": {"texts": ["gezellig", "the house is big"]}},
        check=lambda b: [d["lang"] for d in b] == ["nl", "en"] or pytest.fail(str(b)),
    ),
    Case(
        "gloss",
        "POST",
        "/gloss",
        200,
        env="data",
        request={"json": {"lang": "nl", "words": ["fiets", "zzzz"]}},
        check=_gloss,
    ),
    Case(
        "gloss-no-dictionary",
        "POST",
        "/gloss",
        503,
        request={"json": {"lang": "nl", "words": ["fiets"]}},
        check=detail("build_dictionary"),
    ),
    Case(
        "entry",
        "POST",
        "/entry",
        200,
        env="data",
        request={"json": {"lang": "nl", "word": "doet"}},
        check=_entry,
    ),
    Case(
        "entry-no-dictionary",
        "POST",
        "/entry",
        503,
        request={"json": {"lang": "nl", "word": "doet"}},
    ),
    Case(
        "levels",
        "POST",
        "/levels",
        200,
        request={
            "json": {
                "lang": "nl",
                "lemmas": [{"lemma": "huis", "pos": "NOUN"}, {"lemma": "wegmoeten", "pos": "VERB"}],
            }
        },
        check=lambda b: b == {"huis": "A1"} or pytest.fail(str(b)),
    ),
    Case(
        "translate",
        "POST",
        "/translate",
        200,
        uses=("fake_mt",),
        request={"json": {"source": "nl", "target": "en", "texts": ["hallo"]}},
        check=lambda b: b[0]["translation"] == "HALLO" or pytest.fail(str(b)),
    ),
    Case(
        "translate-no-model",
        "POST",
        "/translate",
        503,
        request={"json": {"source": "nl", "target": "en", "texts": ["hallo"]}},
        check=detail("fetch_mt_model"),
    ),
    Case(
        "translate-too-large",
        "POST",
        "/translate",
        413,
        request={"json": {"source": "nl", "target": "en", "texts": ["x" * 2000] * 11}},
    ),
    Case(
        "translate-align",
        "POST",
        "/translate/align",
        200,
        uses=("fake_mt",),
        request={
            "json": {
                "source": "nl",
                "target": "en",
                "items": [{"text": "Hij stond woordeloos te kijken", "spans": [[10, 20]]}],
            }
        },
        check=lambda b: {"translation", "words"} <= set(b[0]) or pytest.fail(str(b)),
    ),
    Case(
        "translate-align-no-model",
        "POST",
        "/translate/align",
        503,
        request={
            "json": {
                "source": "nl",
                "target": "en",
                "items": [{"text": "Hij kijkt", "spans": [[0, 3]]}],
            }
        },
    ),
    Case(
        "translate-pairs",
        "POST",
        "/translate/pairs",
        200,
        uses=("fake_mt",),
        request={
            "json": {
                "source": "nl",
                "target": "en",
                "items": [
                    {
                        "text": "Hij kijkt",
                        "spans": [[0, 3], [4, 9]],
                        "translation": "HIJ KIJKT",
                    }
                ],
            }
        },
        check=lambda b: (
            {"translation", "pairs", "english", "source"} <= set(b[0]) or pytest.fail(str(b))
        ),
    ),
    Case(
        "translate-pairs-no-model",
        "POST",
        "/translate/pairs",
        503,
        request={
            "json": {
                "source": "nl",
                "target": "en",
                "items": [{"text": "Hij kijkt", "spans": [[0, 3]]}],
            }
        },
    ),
    Case(
        "forms",
        "POST",
        "/forms",
        200,
        env="data",
        request={"json": {"lang": "nl", "lemmas": [{"lemma": "huis", "pos": "NOUN"}]}},
        check=_forms,
    ),
    Case(
        "forms-no-dictionary",
        "POST",
        "/forms",
        503,
        request={"json": {"lang": "nl", "lemmas": [{"lemma": "huis", "pos": "NOUN"}]}},
        check=detail("build_dictionary"),
    ),
    Case(
        "sentences",
        "POST",
        "/sentences",
        200,
        env="data",
        request={"json": {"lang": "nl", "lemmas": ["huis", "xyzzy"], "limit": 2}},
        check=_sentences,
    ),
    Case(
        "sentences-no-db",
        "POST",
        "/sentences",
        503,
        request={"json": {"lang": "nl", "lemmas": ["huis"]}},
        check=detail("build_sentences"),
    ),
    Case(
        "similar-no-dictionary",
        "POST",
        "/similar",
        503,
        request={"json": {"lang": "nl", "words": [{"lemma": "hond", "pos": "NOUN"}]}},
    ),
    Case(
        "similar-bad-body",
        "POST",
        "/similar",
        422,
        request={"json": {"lang": "nl", "words": ["hond"]}},
    ),
    Case(
        "grammar",
        "POST",
        "/grammar",
        200,
        request={"json": {"lang": "nl", "texts": ["Morgen ga ik naar school.", ""]}},
        check=_grammar,
    ),
    Case("grammar-bad-body", "POST", "/grammar", 422, request={"json": {"lang": "nl"}}),
    Case(
        "grammar-examples",
        "GET",
        "/grammar/examples",
        200,
        env="data",
        request={"params": {"topic": "inversion", "limit": 3}},
        check=_grammar_examples,
    ),
    Case(
        "grammar-examples-no-db",
        "GET",
        "/grammar/examples",
        503,
        request={"params": {"topic": "inversion"}},
        check=detail("Sentence database not found"),
    ),
    Case(
        "grammar-examples-topic",
        "GET",
        "/grammar/examples",
        422,
        request={"params": {"topic": "Bad Topic"}},
    ),
    Case(
        "grammar-examples-limit",
        "GET",
        "/grammar/examples",
        422,
        request={"params": {"topic": "er", "limit": 401}},
    ),
    # ---- imports / OCR (group I)
    Case(
        "extract-url",
        "POST",
        "/extract/url",
        200,
        uses=("offline_fetch",),
        request={"json": {"url": "https://example.com/artikel"}},
        check=keys("title", "text", "url"),
    ),
    Case("extract-url-bad-body", "POST", "/extract/url", 422, request={"json": {}}),
    Case(
        "extract-pdf",
        "POST",
        "/extract/pdf",
        200,
        request=upload("a.pdf", pdf(), "application/pdf"),
        check=lambda b: (
            (b["pages"] == 1 and b["needs_ocr"] is False and "fiets" in b["text"])
            or pytest.fail(str(b))
        ),
    ),
    Case(
        "extract-pdf-empty",
        "POST",
        "/extract/pdf",
        400,
        request=upload("a.pdf", b"", "application/pdf"),
    ),
    Case("extract-pdf-no-file", "POST", "/extract/pdf", 422),
    Case(
        "thumbnail",
        "POST",
        "/thumbnail",
        200,
        request=upload("a.png", png(), "image/png"),
        content_type="image/webp",
    ),
    Case(
        "thumbnail-not-an-image",
        "POST",
        "/thumbnail",
        415,
        request=upload("a.txt", b"plain", "text/plain"),
    ),
    Case(
        "ocr-no-engine",
        "POST",
        "/ocr",
        503,
        uses=("no_rapidocr",),
        request=upload("a.png", png(), "image/png"),
        check=detail("vuurtoren-nlp[ocr]"),
    ),
    Case("ocr-lang", "POST", "/ocr?lang=xx", 422, request=upload("a.png", png(), "image/png")),
    Case(
        "ocr-text",
        "POST",
        "/ocr/text",
        200,
        request={"json": {"pages": [_SCAN_PAGE], "review": True}},
        uses=("no_rapidocr",),
        check=_ocr_text,
    ),
    Case(
        "ocr-text-no-review",
        "POST",
        "/ocr/text",
        200,
        request={"json": {"pages": [_BLANK_PAGE]}},
        check=_no_review,
    ),
    Case(
        "ocr-text-lang",
        "POST",
        "/ocr/text",
        422,
        request={"json": {"lang": "xx", "pages": [_BLANK_PAGE]}},
    ),
    Case("ocr-text-no-pages", "POST", "/ocr/text", 422, request={"json": {"pages": []}}),
    Case(
        "ocr-text-same-page",
        "POST",
        "/ocr/text",
        422,
        request={"json": {"pages": [_BLANK_PAGE, _BLANK_PAGE]}},
    ),
    Case(
        "ocr-page",
        "POST",
        "/ocr/page",
        200,
        request={
            "files": {"photo": ("p.jpg", png((100, 140)), "image/jpeg")},
            "data": {"n": "1", "hint": json.dumps(_SCAN_PAGE)},
        },
        uses=("fake_reader",),
        check=_ocr_page,
    ),
    Case(
        "ocr-page-no-engine",
        "POST",
        "/ocr/page",
        503,
        uses=("no_rapidocr",),
        request={"files": {"photo": ("p.png", png(), "image/png")}, "data": {"n": "1"}},
        check=detail("vuurtoren-nlp[ocr]"),
    ),
    Case(
        "ocr-page-hint-n",
        "POST",
        "/ocr/page",
        422,
        uses=("fake_reader",),
        request={
            "files": {"photo": ("p.png", png(), "image/png")},
            "data": {"n": "1", "hint": json.dumps({**_SCAN_PAGE, "n": 2})},
        },
    ),
    Case(
        "ocr-page-not-an-image",
        "POST",
        "/ocr/page",
        415,
        uses=("fake_reader",),
        request={"files": {"photo": ("p.txt", b"plain", "text/plain")}, "data": {"n": "1"}},
    ),
    Case(
        "ocr-pages",
        "POST",
        "/ocr/pages",
        200,
        # Needs no engine: the pages name the server's engine, which is not installed here.
        request={"json": {"pages": [{**_SCAN_PAGE, "engine": RapidReader.name}], "review": True}},
        uses=("no_rapidocr",),
        check=_ocr_text,
    ),
    Case(
        "ocr-pages-mlkit",
        "POST",
        "/ocr/pages",
        422,
        request={"json": {"pages": [_SCAN_PAGE]}},
        uses=("fake_reader",),
    ),
    Case("ocr-pages-no-pages", "POST", "/ocr/pages", 422, request={"json": {"pages": []}}),
    Case(
        "ocr-not-an-image",
        "POST",
        "/ocr",
        415,
        request=upload("a.txt", b"plain text", "text/plain"),
        needs="rapidocr",
    ),
    Case(
        "ocr-png",
        "POST",
        "/ocr",
        200,
        request=upload("a.png", png((300, 120)), "image/png"),
        check=lambda b: (b["pages"] == 1 and None not in b.values()) or pytest.fail(str(b)),
        needs="rapidocr",
    ),
    Case(
        "course-start",
        "POST",
        "/course/ocr",
        200,
        uses=("fake_course",),
        request=upload("b.tiff", tiff(), "image/tiff"),
        check=lambda b: b == {"id": "job-1", "total": 2} or pytest.fail(str(b)),
    ),
    Case(
        "course-start-not-a-file",
        "POST",
        "/course/ocr",
        415,
        request=upload("x.txt", b"hello", "text/plain"),
    ),
    Case(
        "course-start-lang",
        "POST",
        "/course/ocr?lang=xx",
        422,
        request=upload("b.tiff", tiff(), "image/tiff"),
    ),
    Case("course-start-no-file", "POST", "/course/ocr", 422),
    Case(
        "course-status-unknown",
        "GET",
        "/course/ocr/nope",
        404,
        check=detail("no longer on the server"),
    ),
    Case("course-status-after", "GET", "/course/ocr/nope", 422, request={"params": {"after": -1}}),
    Case(
        "course-page-image",
        "GET",
        "/course/ocr/job-1/page/1/image",
        200,
        uses=("fake_course",),
        content_type="image/webp",
    ),
    Case("course-page-image-unknown", "GET", "/course/ocr/nope/page/1/image", 404),
    Case("course-page-image-n", "GET", "/course/ocr/job-1/page/x/image", 422),
    Case(
        "course-cancel",
        "POST",
        "/course/ocr/job-1/cancel",
        200,
        uses=("fake_course",),
        check=lambda b: b == {"status": "cancelled"} or pytest.fail(str(b)),
    ),
    Case("course-cancel-unknown", "POST", "/course/ocr/nope/cancel", 404),
]


@pytest.fixture
def no_pack_work(monkeypatch: pytest.MonkeyPatch) -> None:
    """Nothing is fetched: the pack calls the admin routes make are answered here."""
    monkeypatch.setattr(packs, "ensure_in_background", lambda force=False: True)
    monkeypatch.setattr(packs, "install_on_demand", lambda name: True)


@pytest.fixture
def no_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(name: str) -> bool:
        raise packs.NoRuntime("asr-nl needs a library this image does not have")

    monkeypatch.setattr(packs, "install_on_demand", refuse)


@pytest.fixture
def no_syntaxdot_download(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(syntaxdot_get, "start", lambda: False)


@pytest.fixture
def phone_archive(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    archive = tmp_path / "dictionary-nl-9.9.9.tar.gz"
    archive.write_bytes(b"\x1f\x8bfake")
    monkeypatch.setattr(packs, "phone_archive", lambda file: archive)


@pytest.fixture
def audio_clip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    clips = tmp_path / "audio-nl"
    (clips / "female").mkdir(parents=True)
    (clips / "female" / "word-0123456789abcdef.mp3").write_bytes(b"ID3fake")
    monkeypatch.setenv("VUURTOREN_AUDIO_DIR", str(clips))


@pytest.fixture
def tts_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VUURTOREN_TTS_DIR", VOICE)
    monkeypatch.setattr(speech, "_voice", None)


@pytest.fixture
def fake_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    """The scan engine reads one word at the hint's first word (CI has no models)."""
    from vuurtoren_nlp import scan_read

    class Fake:
        name = "fake"
        thresholds = scan_read.RAPID

        def available(self) -> bool:
            return True

        def missing(self) -> str:
            return ""

        def read_page(
            self, photo: Image.Image, hint: ScanPage | None, regions: object = ()
        ) -> list[ScanWord]:
            return list(hint.words) if hint else []

    monkeypatch.setattr(scan_read, "reader", Fake)
    monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")


@pytest.fixture
def no_rapidocr(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rapid, "available", lambda: False)


def test_the_table_covers_every_route() -> None:
    in_app = {(m, r.path) for r in api_routes() for m in sorted(r.methods or ())}
    assert len(in_app) == 35

    from starlette.routing import compile_path

    covered: set[tuple[str, str]] = set()
    for case in CASES:
        path = case.path.split("?")[0]
        for method, pattern in in_app:
            regex, _, _ = compile_path(pattern)
            if method == case.method and regex.match(path):
                covered.add((method, pattern))
    assert covered == in_app, sorted(in_app - covered)


def _skip_without(needs: str | None) -> None:
    if needs == "rapidocr" and not rapid.available():
        pytest.skip("rapidocr not installed")
    if needs == "voice" and not (Path(VOICE).is_dir() and importlib.util.find_spec("piper")):
        pytest.skip("the tts-nl voice is not downloaded")


@pytest.mark.parametrize("case", CASES, ids=[c.id for c in CASES])
def test_route_shape(case: Case, request: pytest.FixtureRequest) -> None:
    _skip_without(case.needs)
    request.getfixturevalue("data_env" if case.env == "data" else "empty_env")
    for name in case.uses:
        request.getfixturevalue(name)
    res = TestClient(app).request(case.method, case.path, **case.request)
    assert res.status_code == case.status, res.text[:300]
    if case.content_type:
        assert res.headers["content-type"].split(";")[0] == case.content_type
        assert res.content
    elif res.headers["content-type"].startswith("application/json") and case.check:
        case.check(res.json())
    if case.status >= 400:
        assert "detail" in res.json()


# ------------------------------------------------------------------------------- the token


def _token_requests() -> list[tuple[str, str]]:
    return sorted(
        {(c.method, c.path.split("?")[0]) for c in CASES},
    )


@pytest.mark.parametrize(("method", "path"), _token_requests(), ids=lambda v: str(v))
def test_with_a_token_set_every_route_needs_it(
    method: str, path: str, empty_env: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VUURTOREN_NLP_TOKEN", TOKEN)
    client = TestClient(app)
    for headers in ({}, {TOKEN_HEADER: "wrong"}):
        res = client.request(method, path, headers=headers)
        assert res.status_code == 401, (headers, res.text[:200])
        assert res.json() == {"detail": "Missing or wrong token."}


def test_the_right_token_lets_a_request_through(
    empty_env: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VUURTOREN_NLP_TOKEN", TOKEN)
    client = TestClient(app)
    assert client.get("/health", headers={TOKEN_HEADER: TOKEN}).status_code == 200
    res = client.post(
        "/levels",
        headers={TOKEN_HEADER: TOKEN},
        json={"lang": "nl", "lemmas": [{"lemma": "huis", "pos": "NOUN"}]},
    )
    assert res.status_code == 200 and res.json() == {"huis": "A1"}


def test_without_a_token_nothing_is_guarded(empty_env: Path) -> None:
    assert "VUURTOREN_NLP_TOKEN" not in os.environ
    assert TestClient(app).get("/health").status_code == 200


def test_a_refused_request_still_carries_the_cors_headers(
    empty_env: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """CORS is the outer layer: the browser can read the 401."""
    monkeypatch.setenv("VUURTOREN_NLP_TOKEN", TOKEN)
    origin = "http://localhost:5173"
    res = TestClient(app).get("/health", headers={"Origin": origin})
    assert res.status_code == 401
    assert res.headers["access-control-allow-origin"] == origin


# ---------------------------------------------------------------------------- the snapshot


def _schema_ref(schema: dict[str, Any] | None) -> Any:
    if not schema:
        return None
    if "$ref" in schema:
        return schema["$ref"].rsplit("/", 1)[-1]
    if schema.get("type") == "array":
        return ["array", _schema_ref(schema.get("items"))]
    return schema.get("type")


def _snapshot() -> dict[str, Any]:
    spec = app.openapi()
    routes: dict[tuple[str, str], APIRoute] = {
        (m, r.path): r for r in api_routes() for m in r.methods or ()
    }
    out: dict[str, Any] = {}
    for path, item in sorted(spec["paths"].items()):
        for method, op in sorted(item.items()):
            route = routes[(method.upper(), path)]
            body = op.get("requestBody", {}).get("content", {})
            out[f"{method.upper()} {path}"] = {
                "operationId": op["operationId"],
                "name": route.name,
                "parameters": [
                    {
                        "name": p["name"],
                        "in": p["in"],
                        "required": p.get("required", False),
                        "schema": p["schema"],
                    }
                    for p in op.get("parameters", [])
                ],
                "requestBody": {ct: _schema_ref(v.get("schema")) for ct, v in sorted(body.items())}
                or None,
                "responses": {
                    code: {
                        ct: _schema_ref(v.get("schema"))
                        for ct, v in sorted(r.get("content", {}).items())
                    }
                    for code, r in sorted(op["responses"].items())
                },
                "options": {
                    "response_model_exclude_none": route.response_model_exclude_none,
                    "response_model_exclude_unset": route.response_model_exclude_unset,
                    "response_model_exclude_defaults": route.response_model_exclude_defaults,
                    "status_code": route.status_code,
                },
            }
    return out


def test_openapi_snapshot() -> None:
    now = _snapshot()
    if os.environ.get("UPDATE_API_SNAPSHOT") == "1":
        SNAPSHOT.write_text(json.dumps(now, indent=2, sort_keys=True) + "\n")
    assert len(now) == 35
    assert now == json.loads(SNAPSHOT.read_text())


def test_the_options_that_do_not_show_in_openapi_are_pinned() -> None:
    """exclude_none / exclude_unset change the answer, not the schema: pin them on the routes."""
    by_path = {r.path: r for r in api_routes()}
    assert by_path["/extract/url"].response_model_exclude_none is True
    assert by_path["/extract/pdf"].response_model_exclude_none is True
    assert by_path["/ocr"].response_model_exclude_none is True
    assert by_path["/ocr/text"].response_model_exclude_none is True
    assert by_path["/ocr/pages"].response_model_exclude_none is True
    assert by_path["/forms"].response_model_exclude_none is True
    assert by_path["/gloss"].response_model_exclude_unset is True
    assert by_path["/ocr/page"].response_model_exclude_unset is True
    others = [
        p
        for p, r in by_path.items()
        if p
        not in {
            "/extract/url",
            "/extract/pdf",
            "/ocr",
            "/ocr/text",
            "/ocr/pages",
            "/forms",
            "/gloss",
            "/ocr/page",
        }
        and (r.response_model_exclude_none or r.response_model_exclude_unset)
    ]
    assert others == []
