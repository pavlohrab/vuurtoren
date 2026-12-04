"""The day's news: one entry per draft, written to the server's ``news/nl`` files.

``build_news.py`` reads the drafts of the Node writer (``server/news``), analyses each text and
adds what the app cannot make on a phone (tokens, side-by-side pairs, grammar), in the layout of
the bundled stories. ``publish`` writes the day file and the index.
"""

from __future__ import annotations

import json
import os
from collections.abc import Sequence
from datetime import date as Date
from datetime import timedelta
from pathlib import Path
from typing import Any

from vuurtoren_nlp import translate
from vuurtoren_nlp.analyzer import analyzer_version
from vuurtoren_nlp.models import Token
from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.stories import count_words
from vuurtoren_nlp.story_extras import extras_meta, pack_tokens, story_extras

MIN_ITEMS = 3


def sentence_lines(tokens: Sequence[Token]) -> list[tuple[int, int]]:
    """``(start, end)`` of each spaCy sentence, from its first to its last token."""
    spans: dict[int, list[int]] = {}
    for t in tokens:
        span = spans.setdefault(t.sent, [t.start, t.end])
        span[1] = t.end
    return [(a, b) for _, (a, b) in sorted(spans.items())]


def news_entry(draft: dict[str, Any]) -> dict[str, Any]:
    """One item of the day file from one draft of the writer."""
    content: str = draft["content"]
    tokens = analyze_texts("nl", [content])[0].tokens
    spans = sentence_lines(tokens)
    english = translate.translate_texts("nl", "en", [content[a:b] for a, b in spans])
    lines = [(a, b, e["translation"]) for (a, b), e in zip(spans, english, strict=True)]
    extras = story_extras(content, tokens, lines)
    return {
        "slug": draft["slug"],
        "title": draft["title"],
        "level": draft["level"],
        "summary": draft["summary"],
        "kind": draft.get("kind", "news"),
        "licence": "",
        "review": "ai-written",
        "words": count_words(tokens, {}, 0).words,
        "content": content,
        "sentences": [[a, b, en] for a, b, en in lines],
        "analyzerVersion": analyzer_version(),
        "tokens": pack_tokens(tokens),
        **extras,
        "sources": draft["sources"],
        "published": draft["published"],
    }


def _write(path: Path, data: object) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, path)


def publish(out_dir: Path, date: str, entries: list[dict[str, Any]], keep_days: int = 7) -> bool:
    """Write the day file and index; False (nothing written) without a story or 3 news items."""
    stories = sum(e.get("kind") == "story" for e in entries)
    if not stories and len(entries) < MIN_ITEMS:
        return False
    folder = out_dir / "news" / "nl"
    folder.mkdir(parents=True, exist_ok=True)
    analyzer = analyzer_version()
    _write(
        folder / f"{date}.json",
        {"date": date, "lang": "nl", "extras": extras_meta(analyzer), "items": entries},
    )
    cutoff = Date.fromisoformat(date) - timedelta(days=keep_days)
    days: dict[str, dict[str, Any]] = {}
    index = folder / "index.json"
    if index.exists():
        try:
            for d in json.loads(index.read_text(encoding="utf-8"))["days"]:
                days[d["date"]] = d
        except (ValueError, KeyError, TypeError):
            days = {}
    days[date] = {
        "date": date,
        "items": len(entries),
        "stories": stories,
        "analyzerVersion": analyzer,
    }
    for f in folder.glob("????-??-??.json"):
        try:
            old = Date.fromisoformat(f.stem)
        except ValueError:
            continue
        if old < cutoff:
            f.unlink()
            days.pop(f.stem, None)
    # An index entry without its day file would be a dead link.
    kept = [d for k, d in days.items() if (folder / f"{k}.json").exists()]
    kept.sort(key=lambda d: d["date"], reverse=True)
    _write(index, {"lang": "nl", "days": kept})
    return True
