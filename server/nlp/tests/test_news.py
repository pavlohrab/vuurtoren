"""The day's news: entries from drafts and the published files (vuurtoren_nlp.news)."""

from __future__ import annotations

import json
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

from vuurtoren_nlp import news, story_extras
from vuurtoren_nlp import translate as mt
from vuurtoren_nlp.align import AttentionResult
from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.story_extras import pack_tokens

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_news  # noqa: E402

BUNDLE = Path(__file__).resolve().parents[3] / "content" / "stories" / "stories.json"


class DiagonalEngine:
    """Translates to ``"EN " + text``; forced decoding attends the n-th word to the n-th."""

    def translate(self, texts: list[str]) -> list[str]:
        return ["EN " + t for t in texts]

    def translate_attention(self, texts: list[str]) -> list[AttentionResult]:
        raise AssertionError("the news asks for the English first, then forces it")

    def force_attention(self, texts: list[str], targets: list[str]) -> list[AttentionResult]:
        out = []
        for text, target in zip(texts, targets, strict=True):
            src = ["▁" + w for w in text.split()]
            tgt = ["▁" + w for w in target.split()]
            att = [
                [0.9 if s == min(t, len(src) - 1) else 0.1 / len(src) for s in range(len(src))]
                for t in range(len(tgt))
            ]
            out.append(AttentionResult(target.strip(), src, tgt, att))
        return out


@pytest.fixture(autouse=True)
def model_version(monkeypatch: pytest.MonkeyPatch) -> None:
    """CI has no translation model whose files name the version."""
    monkeypatch.setattr(story_extras, "model_version", lambda: "mt-nl-en test")


@pytest.fixture
def engine(monkeypatch: pytest.MonkeyPatch) -> Iterator[DiagonalEngine]:
    fake = DiagonalEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: fake)
    mt.reset_engine()
    yield fake
    mt.reset_engine()


DRAFT = {
    "slug": "kerk-in-kampen",
    "title": "Kerk in Kampen",
    "content": "In Kampen staat een kerk. De kerk is oud. Veel mensen komen kijken.",
    "level": "A2",
    "summary": "In Kampen staat een kerk.",
    "sources": [{"name": "NU.nl", "title": "Kerk", "url": "https://example.com/x"}],
    "published": "2026-12-03T10:00:00.000Z",
}


def test_pack_tokens_matches_bundle_layout():
    story = json.loads(BUNDLE.read_text(encoding="utf-8"))["stories"][0]
    tokens = analyze_texts("nl", [story["content"]])[0].tokens
    packed = pack_tokens(tokens)

    # Lemmas, frequency and the unlisted flag come from the lexicon pack, SyntaxDot's column from
    # SyntaxDot; CI has neither. So: the same columns, and spaCy's pos, morph, dep, head, sentence
    # and offsets as the bundle.
    assert len(packed) == len(story["tokens"])
    assert all(
        len(t[:12]) == len(w[:12]) == 12 for t, w in zip(packed, story["tokens"], strict=True)
    )
    assert [t[2:9] for t in packed] == [w[2:9] for w in story["tokens"]]


def test_news_entry_has_one_line_per_sentence(engine: DiagonalEngine):
    entry = news.news_entry(DRAFT)
    assert len(entry["sentences"]) == 3
    assert all(en.startswith("EN ") for _, _, en in entry["sentences"])
    assert entry["kind"] == "news"
    assert entry["licence"] == ""
    assert entry["review"] == "ai-written"
    assert entry["sources"] == DRAFT["sources"]
    assert entry["published"] == DRAFT["published"]
    assert entry["words"] == 12  # the stories' count: articles are not words
    assert len(entry["pairs"]) == 3
    assert len(entry["tokens"]) > 13


def test_news_entry_keeps_story_kind(engine: DiagonalEngine):
    story = {**DRAFT, "kind": "story", "level": "B1", "sources": []}
    entry = news.news_entry(story)
    assert entry["kind"] == "story"
    assert entry["level"] == "B1"
    assert entry["sources"] == []
    assert news.news_entry(DRAFT)["kind"] == "news"  # an older draft has no kind


def entries(n: int) -> list[dict]:
    return [{"slug": f"s{i}"} for i in range(n)]


def test_publish_skips_under_three(tmp_path: Path):
    assert news.publish(tmp_path, "2026-12-03", entries(2)) is False
    assert list(tmp_path.rglob("*")) == []


def test_publish_writes_day_and_index_and_prunes(tmp_path: Path):
    folder = tmp_path / "news" / "nl"
    folder.mkdir(parents=True)
    (folder / "2026-11-25.json").write_text("{}")  # 8 days old
    (folder / "2026-12-02.json").write_text("{}")
    (folder / "index.json").write_text(
        json.dumps(
            {
                "lang": "nl",
                "days": [
                    {"date": "2026-12-02", "items": 5, "analyzerVersion": "a"},
                    {"date": "2026-11-25", "items": 5, "analyzerVersion": "a"},
                ],
            }
        )
    )
    assert news.publish(tmp_path, "2026-12-03", entries(3)) is True
    day = json.loads((folder / "2026-12-03.json").read_text())
    assert day["date"] == "2026-12-03"
    assert day["lang"] == "nl"
    assert len(day["items"]) == 3
    assert {"format", "analyzerVersion", "model", "pairer"} <= set(day["extras"])
    index = json.loads((folder / "index.json").read_text())
    assert [d["date"] for d in index["days"]] == ["2026-12-03", "2026-12-02"]
    assert index["days"][0]["items"] == 3
    assert not (folder / "2026-11-25.json").exists()
    assert not list(folder.glob("*.tmp"))


def test_publish_story_with_two_news(tmp_path: Path):
    items = [*entries(2), {"slug": "v", "kind": "story"}]
    assert news.publish(tmp_path, "2026-12-03", items) is True
    index = json.loads((tmp_path / "news" / "nl" / "index.json").read_text())
    assert index["days"][0]["items"] == 3
    assert index["days"][0]["stories"] == 1


def test_publish_two_news_no_story(tmp_path: Path):
    items = [*entries(2), {"slug": "x", "kind": "news"}]
    assert news.publish(tmp_path, "2026-12-03", items[:2]) is False
    assert list(tmp_path.rglob("*")) == []


def test_publish_counts_zero_stories(tmp_path: Path):
    assert news.publish(tmp_path, "2026-12-03", entries(3)) is True
    index = json.loads((tmp_path / "news" / "nl" / "index.json").read_text())
    assert index["days"][0]["stories"] == 0


def write_drafts(tmp_path: Path, items: list[dict]) -> Path:
    path = tmp_path / "drafts.json"
    path.write_text(json.dumps({"date": "2026-12-03", "lang": "nl", "items": items}))
    return path


def test_build_drops_a_bad_item_and_goes_on(
    engine: DiagonalEngine, tmp_path: Path, capsys: pytest.CaptureFixture[str]
):
    emoji = {**DRAFT, "slug": "emoji", "content": "In Kampen staat een kerk \U0001f600."}
    missing = {k: v for k, v in DRAFT.items() if k != "title"} | {"slug": "no-title"}
    items = [{**DRAFT, "slug": f"ok{i}"} for i in range(3)] + [emoji, missing]
    out = tmp_path / "out"
    assert build_news.main([str(write_drafts(tmp_path, items)), str(out)]) == 0
    day = json.loads((out / "news" / "nl" / "2026-12-03.json").read_text())
    assert [i["slug"] for i in day["items"]] == ["ok0", "ok1", "ok2"]
    err = capsys.readouterr().err
    assert "emoji" in err
    assert "no-title" in err


def test_build_exits_1_on_a_bad_file(tmp_path: Path):
    bad = tmp_path / "bad.json"
    bad.write_text("not json")
    assert build_news.main([str(bad), str(tmp_path / "out")]) == 1


def test_build_exits_1_without_the_model(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
):
    from vuurtoren_nlp.errors import ServiceError

    def boom(_: dict) -> dict:
        raise ServiceError(503, "no model")

    monkeypatch.setattr(build_news, "news_entry", boom)
    assert build_news.main([str(write_drafts(tmp_path, [DRAFT])), str(tmp_path / "out")]) == 1
    assert "no model" in capsys.readouterr().err
