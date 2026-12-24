"""``today.json``: the A2 story and the first A2 news text of the day, for the website.

A visitor of the website doesn't need the day file of about 300 KB. This file is about 1 KB. The app
doesn't read it. The page that shows it is ``site/today.js``.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from vuurtoren_nlp.covers import cover_for
from vuurtoren_nlp.news import _write

LEVEL = "A2"
# The first sentences: at most three, and no more letters than this unless the first one is longer.
MAX_SENTENCES = 3
MAX_LETTERS = 180


def _start(content: str, sentences: Sequence[Sequence[Any]]) -> list[str]:
    start: list[str] = []
    for a, b, *_ in sentences[:MAX_SENTENCES]:
        sentence = " ".join(content[a:b].split())
        if start and len(" ".join([*start, sentence])) > MAX_LETTERS:
            break
        start.append(sentence)
    return start


def today_entry(item: dict[str, Any], date: str) -> dict[str, Any]:
    """What the website shows of one text. Raises ValueError when a part is missing."""
    entry = {
        "title": item["title"].strip(),
        "start": _start(item["content"], item["sentences"]),
        "words": item["words"],
        # The id of the text in the app (newsTextId in apps/web/src/services/news.ts).
        "cover": cover_for(f"news:nl:{date}:{item['slug']}", item["title"], item["content"]),
    }
    if not (entry["title"] and entry["start"] and all(entry["start"]) and entry["words"] > 0):
        raise ValueError(f"{item['slug']} is not complete")
    return entry


def _source(item: dict[str, Any]) -> dict[str, str]:
    for source in item["sources"]:
        name, url = source["name"].strip(), source["url"]
        if name and url.startswith("https://"):
            return {"name": name, "url": url}
    raise ValueError(f"{item['slug']} has no source with an https address")


def write_today(out_dir: Path, date: str, entries: Sequence[dict[str, Any]]) -> None:
    """Write ``today.json`` beside the day files, after ``publish`` has written the day.

    An incomplete day raises ValueError and leaves the file of the day before. A run for an older
    day changes nothing.
    """
    folder = out_dir / "news" / "nl"
    if any(f.stem > date for f in folder.glob("????-??-??.json")):
        return
    level = [e for e in entries if e.get("level") == LEVEL]
    story = next((e for e in level if e.get("kind") == "story"), None)
    news = next((e for e in level if e.get("kind", "news") == "news"), None)
    if story is None or news is None:
        raise ValueError(f"{date} has no {LEVEL} story or no {LEVEL} news")
    _write(
        folder / "today.json",
        {
            "date": date,
            "lang": "nl",
            "story": today_entry(story, date),
            "news": {**today_entry(news, date), "source": _source(news)},
        },
    )
