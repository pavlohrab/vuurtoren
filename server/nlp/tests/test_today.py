"""``today.json`` for the website: the A2 story and the first A2 news text of the day."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

import pytest

from vuurtoren_nlp import covers, news, story_extras, today

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import build_news  # noqa: E402

COVERS_TS = Path(__file__).resolve().parents[3] / "apps/web/src/services/coverArtwork.ts"
DAY = "2026-12-14"


@pytest.fixture(autouse=True)
def model_version(monkeypatch: pytest.MonkeyPatch) -> None:
    """CI has no translation model whose files name the version."""
    monkeypatch.setattr(story_extras, "model_version", lambda: "mt-nl-en test")


def item(slug: str, title: str, sentences: list[str], **more: Any) -> dict[str, Any]:
    content = " ".join(sentences)
    spans, at = [], 0
    for s in sentences:
        spans.append([at, at + len(s), "English"])
        at += len(s) + 1
    return {
        "slug": slug,
        "title": title,
        "level": "A2",
        "kind": "news",
        "words": 95,
        "content": content,
        "sentences": spans,
        "sources": [],
        **more,
    }


STORY = item(
    "verhaal-2026-12-14-a2",
    "Kerstlichtjes in de regen",
    [
        "Op een avond in december staat Samira in de hal van haar flat in Breda.",
        "In haar handen heeft ze een doos met kerstlichtjes.",
        "Ze wil de lichtjes aan het hek voor de flat hangen.",
        "Dan zien de buren ze als ze thuiskomen.",
    ],
    kind="story",
    words=377,
)
NEWS = item(
    "nieuwe-regels-bij-het-kopen-van-een-huis",
    "Nieuwe regels bij het kopen van een huis",
    [
        "Vanaf 1 januari gelden er strengere regels voor wie een huis koopt of verkoopt.",
        "Die regels gaan over schade aan de fundering, het deel waarop het huis rust.",
        "Volgens NU.nl wordt het moeilijker om een half miljoen huizen te verkopen.",
    ],
    sources=[
        {"name": "NU.nl", "title": "Regels", "url": "https://www.nu.nl/economie/1/regels.html"},
        {"name": "RTL Nieuws", "title": "Huis", "url": "https://www.rtl.nl/2"},
    ],
)
B1 = {**STORY, "slug": "verhaal-2026-12-14-b1", "level": "B1", "title": "B1"}
SECOND = {**NEWS, "slug": "tweede", "title": "Tweede"}
ITEMS = [{**SECOND, "level": "B1"}, NEWS, SECOND, B1, STORY]


def folder(tmp_path: Path) -> Path:
    return tmp_path / "news" / "nl"


def publish(tmp_path: Path, date: str = DAY, items: list[dict[str, Any]] = ITEMS) -> None:
    assert news.publish(tmp_path, date, items)
    today.write_today(tmp_path, date, items)


def test_today_has_the_a2_story_and_the_first_a2_news(tmp_path: Path):
    publish(tmp_path)
    path = folder(tmp_path) / "today.json"
    assert json.loads(path.read_text(encoding="utf-8")) == {
        "date": DAY,
        "lang": "nl",
        "story": {
            "title": "Kerstlichtjes in de regen",
            "start": [
                "Op een avond in december staat Samira in de hal van haar flat in Breda.",
                "In haar handen heeft ze een doos met kerstlichtjes.",
                "Ze wil de lichtjes aan het hek voor de flat hangen.",
            ],
            "words": 377,
            "cover": 19,
        },
        "news": {
            "title": "Nieuwe regels bij het kopen van een huis",
            "start": [
                "Vanaf 1 januari gelden er strengere regels voor wie een huis koopt of verkoopt.",
                "Die regels gaan over schade aan de fundering, het deel waarop het huis rust.",
            ],
            "words": 95,
            "cover": 2,
            "source": {"name": "NU.nl", "url": "https://www.nu.nl/economie/1/regels.html"},
        },
    }
    assert path.stat().st_size < 1536
    assert not list(folder(tmp_path).glob("*.tmp"))


def test_the_files_of_the_app_stay_the_same(tmp_path: Path):
    a, b = tmp_path / "a", tmp_path / "b"
    assert news.publish(a, DAY, ITEMS)
    publish(b)
    for name in (f"{DAY}.json", "index.json"):
        assert (folder(a) / name).read_bytes() == (folder(b) / name).read_bytes()


def test_a_long_first_sentence_stays_alone_and_whole():
    long = "Een zin " + "die maar doorgaat " * 12 + "tot het eind."
    entry = today.today_entry(item("s", "T", [long, "Kort."], kind="story"), DAY)
    assert entry["start"] == [long]


@pytest.mark.parametrize(
    "items",
    [
        [STORY, B1, {**NEWS, "level": "B1"}],
        [NEWS, SECOND, B1],
        [STORY, {**NEWS, "sources": []}],
        [STORY, {**NEWS, "sources": [{"name": "NU.nl", "url": "http://www.nu.nl/"}]}],
        [STORY, {**NEWS, "sources": [{"name": " ", "url": "https://www.nu.nl/"}]}],
        [{**STORY, "title": ""}, NEWS],
        [{**STORY, "sentences": []}, NEWS],
        [{**STORY, "words": 0}, NEWS],
    ],
)
def test_an_incomplete_day_leaves_the_file_of_before(tmp_path: Path, items: list[dict[str, Any]]):
    publish(tmp_path)
    before = (folder(tmp_path) / "today.json").read_bytes()
    with pytest.raises((ValueError, KeyError)):
        today.write_today(tmp_path, "2026-12-15", items)
    assert (folder(tmp_path) / "today.json").read_bytes() == before


def test_a_run_for_an_older_day_leaves_the_newer_one(tmp_path: Path):
    publish(tmp_path)
    publish(tmp_path, "2026-12-13")
    assert json.loads((folder(tmp_path) / "today.json").read_text())["date"] == DAY


def test_the_file_appears_in_one_step(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    publish(tmp_path)
    before = (folder(tmp_path) / "today.json").read_bytes()

    def stop(*_: object) -> None:
        raise OSError("disk")

    monkeypatch.setattr(news.os, "replace", stop)
    with pytest.raises(OSError, match="disk"):
        today.write_today(tmp_path, DAY, [SECOND, STORY])
    assert (folder(tmp_path) / "today.json").read_bytes() == before


def drafts(tmp_path: Path) -> list[str]:
    path = tmp_path / "drafts.json"
    path.write_text(json.dumps({"date": DAY, "lang": "nl", "items": ITEMS}), encoding="utf-8")
    return [str(path), str(tmp_path)]


def test_the_job_writes_it(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(build_news, "news_entry", lambda i: i)
    assert build_news.main(drafts(tmp_path)) == 0
    assert (folder(tmp_path) / "today.json").exists()


def test_a_fault_in_it_does_not_stop_the_news(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
):
    def fault(*_: object) -> None:
        raise RuntimeError("no cover")

    monkeypatch.setattr(build_news, "news_entry", lambda i: i)
    monkeypatch.setattr(build_news, "write_today", fault)
    assert build_news.main(drafts(tmp_path)) == 0
    assert (folder(tmp_path) / f"{DAY}.json").exists()
    assert (folder(tmp_path) / "index.json").exists()
    out = capsys.readouterr()
    assert "published 5 items" in out.out
    assert "no cover" in out.err


def test_the_subjects_are_the_ones_of_the_app():
    ts = COVERS_TS.read_text(encoding="utf-8")
    block = ts[ts.index("= [") + 2 : ts.index("\n];") + 2]
    sheets = json.loads(re.sub(r",(\s*\])", r"\1", block))
    assert sheets == covers.SHEETS


@pytest.mark.parametrize(
    ("text_id", "title", "opening", "tile"),
    [
        # The subject of the title, one of two pictures of a subject, and no subject at all.
        ("news:nl:2026-12-14:x", "Een schaakbord", "", 60),
        ("news:nl:2026-12-14:a", "De kat", "", 12),
        ("news:nl:2026-12-14:b", "De kat", "", 55),
        ("news:nl:2026-12-14:x", "Niets", "Niets.", 43),
    ],
)
def test_the_cover_is_the_one_the_app_picks(text_id: str, title: str, opening: str, tile: int):
    assert covers.cover_for(text_id, title, opening) == tile
