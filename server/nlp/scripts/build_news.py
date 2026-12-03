"""Build and publish the day's news from the writer's drafts file.

Usage (from server/nlp)::

    uv run python scripts/build_news.py <drafts.json> <out_dir>

Writes ``<out_dir>/news/nl/<date>.json`` and ``index.json``. Needs the translation model.
Exit code 0 when published or skipped (fewer than 3 items), 1 for a bad drafts file.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from vuurtoren_nlp.news import news_entry, publish


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 1
    try:
        drafts = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
        date = str(drafts["date"])
        items = list(drafts["items"])
        if drafts.get("lang") != "nl" or not all(isinstance(i, dict) for i in items):
            raise ValueError("not a nl drafts file")
        entries = [news_entry(i) for i in items]
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"bad drafts file: {e}", file=sys.stderr)
        return 1
    if publish(Path(argv[1]), date, entries):
        print(f"published {len(entries)} items for {date}")
    else:
        print(f"skipped {date}: {len(entries)} items, fewer than 3")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
