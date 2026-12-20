"""Measure sentence translations (Vuurtoren 0.4.7). Subcommands:

    testset   build the test set and its build/test split (measurements/translations)
    run       translate one half (or all) with a named setting (runs/<setting>/)
    judge-batch   write blind judging batches and the judge subagents' prompts (judging/<job>/)
    judge-merge   check the judges' answer files and merge them per item into the runs
    judge-agree   agreement on acceptable or not between two label files
    sheet     make Pavlo's blind sheet for a round (agreement/round-<n>/)
    agree     agreement of each judge with Pavlo's answers for a round

    uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \\
        --out ../../measurements/translations
    VUURTOREN_MT_DIR=~/.local/share/app.vuurtoren.desktop/nlp-data/mt-nl-en \\
        uv run python scripts/mt_bench.py run --setting baseline --split all
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mt_eval import judge, run, sheet, testset  # noqa: E402
from mt_eval.settings import SETTINGS  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
MEASUREMENTS = ROOT / "measurements" / "translations"


def cmd_testset(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.sentences import default_db_path

    out: Path = args.out
    if args.pick_salt and any(p.is_file() for p in (out / "runs").rglob("*")):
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
    meta = run.machine_record(engine, setting, model_dir())
    run.write_run(args.dir / "runs" / setting.name, setting, args.split, rows, total_s, meta)
    rejected = [r for r in rows if r["rejected"]]
    empty = sum(1 for r in rejected if not r["mt"])
    print(f"{setting.name} {args.split}: {len(rows)} items in {total_s:.1f} s")
    print(f"  rejected {len(rejected)} (empty output {empty})")


def _load_jsonl(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]


def cmd_judge_batch(args: argparse.Namespace) -> None:
    items = testset.load_items(args.dir / "testset.jsonl")
    if args.split != "all":
        items = [it for it in items if it.split == args.split]
    if args.ids:
        text = args.ids.read_text(encoding="utf-8")
        wanted = set(json.loads(text)) if text.lstrip().startswith("[") else set(text.split())
        items = [it for it in items if it.id in wanted]
    cands: list[judge.Candidate] = []
    for setting in args.run:
        target = f"runs/{setting}"
        cands += judge.run_candidates(
            target, items, _load_jsonl(args.dir / target / "translations.jsonl")
        )
    if args.refs:
        cands += judge.ref_candidates(items)
    if not cands:
        sys.exit("nothing to judge: give --run and/or --refs")
    job = args.dir / "judging" / args.job
    cache = judge.JudgeCache(args.dir / "judge-cache.jsonl")
    batches = judge.write_judge_job(job, cands, args.judges.split(","), cache, args.size, args.seed)
    total = sum(len(paths) for paths in batches.values())
    print(f"{len(cands)} candidates, {total} batches in {job}")
    for p in sorted(job.glob("*/prompt-*.txt")):
        print(f"  {p}")


def cmd_judge_merge(args: argparse.Namespace) -> None:
    items = testset.load_items(args.dir / "testset.jsonl")
    cache = judge.JudgeCache(args.dir / "judge-cache.jsonl")
    report = judge.merge_judge_job(args.dir / "judging" / args.job, args.dir, cache, items)
    print(json.dumps(report, indent=2, ensure_ascii=False))


def cmd_judge_agree(args: argparse.Namespace) -> None:
    print(json.dumps(judge.agreement(judge.labels_of(args.a), judge.labels_of(args.b)), indent=2))


def _round_dir(root: Path, n: int) -> Path:
    return root / "agreement" / f"round-{n}"


def cmd_sheet(args: argparse.Namespace) -> None:
    folder = _round_dir(args.dir, args.round)
    if (folder / "key.json").exists():
        sys.exit(f"{folder} holds round {args.round} already: Pavlo may be rating it")
    exclude: set[str] = set()
    for key in (args.dir / "agreement").glob("round-*/key.json"):
        exclude |= set(json.loads(key.read_text(encoding="utf-8")))
    items = testset.load_items(args.dir / "testset.jsonl")
    rows = _load_jsonl(args.dir / "runs" / args.run / "translations.jsonl")
    ids = sheet.pick_sample(items, rows, n=args.n, seed=args.seed, exclude=exclude)
    by_id = {it.id: it for it in items}
    english = {r["id"]: r["en"] for r in rows}
    html = sheet.render_sheet([(by_id[i].nl, english[i]) for i in ids], args.round)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "key.json").write_text(json.dumps(ids, indent=1) + "\n", encoding="utf-8")
    (folder / "sheet.html").write_text(html, encoding="utf-8")
    counts = Counter((by_id[i].source, by_id[i].bucket) for i in ids)
    print(f"{len(ids)} entries from runs/{args.run}, test half: {folder / 'sheet.html'}")
    for (source, bucket), n in sorted(counts.items()):
        print(f"  {source:10} {bucket:7} {n}")


def cmd_agree(args: argparse.Namespace) -> None:
    folder = _round_dir(args.dir, args.round)
    key = json.loads((folder / "key.json").read_text(encoding="utf-8"))
    answers = json.loads((folder / "pavlo.json").read_text(encoding="utf-8"))
    pavlo = judge.pavlo_labels(answers, key)
    judges = {}
    for path in sorted((args.dir / "runs" / args.run).glob("judge-*.jsonl")):
        result = judge.agreement(judge.labels_of(path), pavlo)
        if result["n"]:
            judges[path.stem.removeprefix("judge-")] = result
    out = {
        "round": args.round,
        "run": args.run,
        "rubric": judge.RUBRIC_VERSION,
        "rated": len(pavlo),
        "judges": judges,
    }
    text = json.dumps(out, indent=2) + "\n"
    (folder / "agreement.json").write_text(text, encoding="utf-8")
    print(text, end="")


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
    jb = sub.add_parser("judge-batch", help="write blind judging batches for judge subagents")
    jb.add_argument("--job", required=True, help="job name (a new folder under judging/)")
    jb.add_argument("--run", action="append", default=[], choices=sorted(SETTINGS))
    jb.add_argument("--refs", action="store_true", help="judge the human reference English too")
    jb.add_argument("--split", required=True, choices=("build", "test", "all"))
    jb.add_argument(
        "--judges",
        required=True,
        help="comma-separated judge names with the model version, e.g. sonnet-<version>",
    )
    jb.add_argument(
        "--ids",
        type=Path,
        help="only these items: a JSON list of ids (a sheet's key.json) or one id a line",
    )
    jb.add_argument("--size", type=int, default=judge.BATCH_SIZE)
    jb.add_argument("--seed", type=int, default=judge.SEED)
    jb.add_argument("--dir", type=Path, default=MEASUREMENTS)
    jb.set_defaults(func=cmd_judge_batch)
    jm = sub.add_parser("judge-merge", help="merge the judges' answer files into the runs")
    jm.add_argument("--job", required=True)
    jm.add_argument("--dir", type=Path, default=MEASUREMENTS)
    jm.set_defaults(func=cmd_judge_merge)
    ja = sub.add_parser("judge-agree", help="agreement between two label files")
    ja.add_argument("a", type=Path, help="judge-<judge>.jsonl or an {id: bool} JSON file")
    ja.add_argument("b", type=Path)
    ja.set_defaults(func=cmd_judge_agree)
    sh = sub.add_parser("sheet", help="Pavlo's blind sheet for a round, from the test half")
    sh.add_argument("--round", type=int, required=True)
    sh.add_argument("--run", default="baseline", choices=sorted(SETTINGS))
    sh.add_argument("--n", type=int, default=sheet.SHEET_SIZE)
    sh.add_argument("--seed", type=int, default=testset.SEED)
    sh.add_argument("--dir", type=Path, default=MEASUREMENTS)
    sh.set_defaults(func=cmd_sheet)
    ag = sub.add_parser("agree", help="each judge against Pavlo's answers for a round")
    ag.add_argument("--round", type=int, required=True)
    ag.add_argument("--run", default="baseline", choices=sorted(SETTINGS))
    ag.add_argument("--dir", type=Path, default=MEASUREMENTS)
    ag.set_defaults(func=cmd_agree)
    args = ap.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
