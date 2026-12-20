"""Measure sentence translations (Vuurtoren 0.4.7). Subcommands:

    testset   build the test set and its build/test split (measurements/translations)

    uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \\
        --out ../../measurements/translations
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mt_eval import testset  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]


def cmd_testset(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.sentences import default_db_path

    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    items, paras, notes = testset.build_testset(
        rev=args.wiki_revision,
        out=out,
        stories_path=ROOT / "content" / "stories" / "stories.json",
        starter_path=ROOT / "content" / "starter" / "nl-5000.json",
        sentences_db=args.sentences_db or default_db_path(),
        analyze=testset.app_analyzer(),
        salt=None if args.pick_salt else testset.SALT,
    )
    testset.write_testset(items, paras, out)
    counts = Counter((it.source, it.bucket) for it in items)
    print(json.dumps(notes, ensure_ascii=False))
    print(f"{len(items)} items")
    for (source, bucket), n in sorted(counts.items()):
        print(f"  {source:10} {bucket:7} {n}")
    print("split:", dict(Counter(it.split for it in items)))


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("testset", help="build the test set and its split")
    t.add_argument("--wiki-revision", type=int, required=True, help="nl.wikipedia oldid")
    t.add_argument("--out", type=Path, required=True)
    t.add_argument(
        "--sentences-db",
        type=Path,
        help="sentences-nl.sqlite (default: $VUURTOREN_SENTENCES_PATH or server/nlp/data)",
    )
    t.add_argument(
        "--pick-salt",
        action="store_true",
        help="pick the most even split's salt (once, before any result) instead of SALT",
    )
    t.set_defaults(func=cmd_testset)
    args = ap.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
