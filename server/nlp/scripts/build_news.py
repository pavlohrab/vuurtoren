"""Build and publish the day's news from the writer's drafts file.

Usage (from server/nlp)::

    uv run python scripts/build_news.py <drafts.json> <out_dir>

Writes ``<out_dir>/news/nl/<date>.json`` and ``index.json``, and then ``today.json`` for the
website. A fault in ``today.json`` is logged and doesn't stop the news. Needs the translation model.
Exit code 0 when published or skipped (no story, fewer than 3 news), 1 for a bad drafts file
or when the translation service fails.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.news import news_entry, publish
from vuurtoren_nlp.today import write_today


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
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"bad drafts file: {e}", file=sys.stderr)
        return 1
    entries = []
    for item in items:
        try:
            entries.append(news_entry(item))
        except ServiceError as e:
            print(f"cannot build the news: {e}", file=sys.stderr)
            return 1
        except (ValueError, KeyError, TypeError) as e:
            print(f"dropped {item.get('slug', '?')}: {e!r}", file=sys.stderr)
    if publish(Path(argv[1]), date, entries):
        print(f"published {len(entries)} items for {date}")
        try:
            write_today(Path(argv[1]), date, entries)
        except Exception as e:  # The day's news is out, whatever is wrong with this file.
            print(f"today.json not written: {e!r}", file=sys.stderr)
    else:
        print(f"skipped {date}: {len(entries)} items, no story and fewer than 3 news")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
