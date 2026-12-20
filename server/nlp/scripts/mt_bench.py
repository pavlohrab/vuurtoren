"""Measure sentence translations (Vuurtoren 0.4.7). Subcommands:

    testset   build the test set and its build/test split (measurements/translations)
    run       translate one half (or all) with a named setting (runs/<setting>/)

    uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \\
        --out ../../measurements/translations
    VUURTOREN_MT_DIR=~/.local/share/app.vuurtoren.desktop/nlp-data/mt-nl-en \\
        uv run python scripts/mt_bench.py run --setting baseline --split all
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import sys
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mt_eval import run, testset  # noqa: E402
from mt_eval.settings import SETTINGS  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
MEASUREMENTS = ROOT / "measurements" / "translations"


def cmd_testset(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.sentences import default_db_path

    out: Path = args.out
    if args.pick_salt and any(out.glob("runs/*/translations.jsonl")):
        sys.exit(f"{out}/runs holds a result: the salt stays {testset.SALT}, the halves stay put")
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


def _cpu() -> str:
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("model name"):
                return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or platform.machine()


def cmd_run(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.translate import get_engine, model_dir

    setting = SETTINGS[args.setting]
    items = testset.load_items(args.dir / "testset.jsonl")
    paras = testset.load_paragraphs(args.dir / "paragraphs.jsonl", items)
    if args.split != "all":
        items = [it for it in items if it.split == args.split]
    engine = get_engine()
    start = time.perf_counter()
    rows = run.run_setting(engine, items, paras, setting)
    total_s = time.perf_counter() - start
    model = model_dir()
    digest = hashlib.sha256((model / "model.bin").read_bytes()).hexdigest()[:12]
    meta = {
        "threads": min(4, os.cpu_count() or 1),  # MtEngine's default intra_threads
        "cpu": _cpu(),
        "model": f"{model.name} sha256:{digest}",
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    run.write_run(args.dir / "runs" / setting.name, setting, args.split, rows, total_s, meta)
    rejected = [r for r in rows if r["rejected"]]
    empty = sum(1 for r in rejected if not r["mt"])
    print(f"{setting.name} {args.split}: {len(rows)} items in {total_s:.1f} s")
    print(f"  rejected {len(rejected)} (empty output {empty})")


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
        help="pick the most even split's salt instead of SALT (refused once runs/ holds a result)",
    )
    t.set_defaults(func=cmd_testset)
    r = sub.add_parser("run", help="translate with a named setting")
    r.add_argument("--setting", required=True, choices=sorted(SETTINGS))
    r.add_argument("--split", required=True, choices=("build", "test", "all"))
    r.add_argument("--dir", type=Path, default=MEASUREMENTS, help="measurements/translations")
    r.set_defaults(func=cmd_run)
    args = ap.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
