"""Measure sentence translations (Vuurtoren 0.4.7). Subcommands:

    testset   build the test set and its build/test split (measurements/translations)
    run       translate one half (or all) with a named setting (runs/<setting>/)
    judge-batch   write blind judging batches and the judge subagents' prompts (judging/<job>/)
    judge-merge   check the judges' answer files and merge them per item into the runs
    judge-agree   agreement on acceptable or not between two label files
    sheet     make Pavlo's blind sheet for a round (agreement/round-<n>/)
    agree     each judge against Pavlo's (or a named stand-in rater's) answers for a round,
              and every judge pair; writes pavlo.json without news notes
    rater-label   a round's stand-in label from two rater passes (judge-batch --rater)
    checks    fit the translation checks on the build half, score them on the test half
              (checks/fit.json, checks/scores.json)
    ai        AI English for the sentences the kept checks flag or the model rejects: the
              translate job, then its judge job, then ai/<model>/summary.json

    uv run python scripts/mt_bench.py testset --wiki-revision 70390584 \\
        --out ../../measurements/translations
    VUURTOREN_MT_DIR=~/.local/share/app.vuurtoren.desktop/nlp-data/mt-nl-en \\
        uv run python scripts/mt_bench.py run --setting baseline --split all
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mt_eval import ai_english, checks_eval, judge, run, sheet, testset  # noqa: E402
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
    from vuurtoren_nlp.translate import clean_source, get_engine, model_dir

    setting = SETTINGS[args.setting]
    items = _items(args)
    paras = testset.load_paragraphs(args.dir / "paragraphs.jsonl", items, args.news_cache)
    if args.split != "all":
        items = [it for it in items if it.split == args.split]
    if args.paired and setting.name == "baseline":
        sys.exit("--paired times the baseline before a candidate: name a candidate setting")
    engine = get_engine()
    if args.paired:
        # One untimed batch first, so the baseline does not pay the engine's set-up alone.
        warmup = [clean_source(it.nl) for it in items[: run.BATCH_SIZE]]
        engine.translate(warmup)
        load_before = os.getloadavg()[0]
        start = time.perf_counter()
        base_rows = run.run_setting(engine, items, paras, SETTINGS["baseline"])
        base_s = time.perf_counter() - start
    start = time.perf_counter()
    rows = run.run_setting(engine, items, paras, setting)
    total_s = time.perf_counter() - start
    meta = run.machine_record(engine, setting, model_dir())
    run_dir = args.dir / "runs" / setting.name
    run.write_run(run_dir, setting, args.split, rows, total_s, meta)
    if args.paired:
        # The baseline's rows are only timed: runs/baseline keeps the English that was judged.
        judged = args.dir / "runs" / "baseline" / "translations.jsonl"
        before = {r["id"]: r["en"] for r in _load_jsonl(judged)} if judged.exists() else {}
        paired = {
            "setting": setting.name,
            "baseline": "baseline",
            "split": args.split,
            "n": len(rows),
            "order": ["baseline", setting.name],
            "warmup": len(warmup),
            "loadavg_1m_before": round(load_before, 2),
            **run.paired_check(base_s, total_s),
            "baseline_english_changed": [
                r["id"] for r in base_rows if r["id"] in before and before[r["id"]] != r["en"]
            ],
        }
        paired.update((k, v) for k, v in meta.items() if k not in paired)
        text = json.dumps(paired, indent=2) + "\n"
        (run_dir / f"paired-{args.split}.json").write_text(text, encoding="utf-8")
        print(
            f"paired: baseline {base_s:.1f} s, {setting.name} {total_s:.1f} s, limit "
            f"{paired['limit_s']:.1f} s ({'within' if paired['within_limit'] else 'over'})"
        )
    rejected = [r for r in rows if r["rejected"]]
    empty = sum(1 for r in rejected if not r["mt"])
    print(f"{setting.name} {args.split}: {len(rows)} items in {total_s:.1f} s")
    print(f"  rejected {len(rejected)} (empty output {empty})")


def _items(args: argparse.Namespace) -> list[testset.Item]:
    return testset.load_items(args.dir / "testset.jsonl", args.news_cache)


def _load_jsonl(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines()]


def cmd_judge_batch(args: argparse.Namespace) -> None:
    items = _items(args)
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
    names = args.judges.split(",")
    if args.rater:
        batches = judge.write_rater_job(job, cands, names, args.size, args.seed)
    else:
        cache = judge.JudgeCache(args.dir / "judge-cache.jsonl")
        batches = judge.write_judge_job(job, cands, names, cache, args.size, args.seed)
    total = sum(len(paths) for paths in batches.values())
    print(f"{len(cands)} candidates, {total} batches in {job}")
    for p in sorted(job.glob("*/prompt-*.txt")):
        print(f"  {p}")


def cmd_judge_merge(args: argparse.Namespace) -> None:
    job = args.dir / "judging" / args.job
    if json.loads((job / "job.json").read_text(encoding="utf-8"))["kind"] == "rater":
        report = judge.merge_rater_job(job, args.dir)
    else:
        items = _items(args)
        cache = judge.JudgeCache(args.dir / "judge-cache.jsonl")
        report = judge.merge_judge_job(job, args.dir, cache, items)
    print(json.dumps(report, indent=2, ensure_ascii=False))


def cmd_judge_agree(args: argparse.Namespace) -> None:
    print(json.dumps(judge.agreement(judge.labels_of(args.a), judge.labels_of(args.b)), indent=2))


def _round_dir(root: Path, n: int) -> Path:
    return root / "agreement" / f"round-{n}"


def _round_entries(
    root: Path, run_name: str, ids: list[str], news_cache: Path | None
) -> tuple[list[str], list[str]]:
    """The Dutch and the run's English of ``ids`` (news text read from the cache)."""
    by_id = {it.id: it for it in testset.load_items(root / "testset.jsonl", news_cache)}
    rows = _load_jsonl(root / "runs" / run_name / "translations.jsonl")
    english = {r["id"]: r["en"] for r in rows}
    return [by_id[i].nl for i in ids], [english.get(i, "") for i in ids]


def _pairs_of(nl: list[str], en: list[str]) -> list[str]:
    return [judge.pair_key(d, e) for d, e in zip(nl, en, strict=True)]


def _changed_entries(made: dict, nl: list[str], en: list[str]) -> list[str]:
    """Entry numbers whose Dutch and English differ from the ones the sheet was made with."""
    now = _pairs_of(nl, en)
    return [str(n) for n, (a, b) in enumerate(zip(now, made["pairs"], strict=True), 1) if a != b]


def _write_sheet(folder: Path, round_no: int, nl: list[str], en: list[str]) -> None:
    html = sheet.render_sheet(list(zip(nl, en, strict=True)), round_no)
    (folder / "sheet.html").write_text(html, encoding="utf-8")


def cmd_sheet(args: argparse.Namespace) -> None:
    folder = _round_dir(args.dir, args.round)
    if args.rewrite:
        ids = json.loads((folder / "key.json").read_text(encoding="utf-8"))
        made = json.loads((folder / "pairs.json").read_text(encoding="utf-8"))
        nl, en = _round_entries(args.dir, made["run"], ids, args.news_cache)
        changed = _changed_entries(made, nl, en)
        if changed:
            sys.exit(
                f"runs/{made['run']} no longer shows the English of round {args.round} (entry "
                f"{', '.join(changed)}): make a new round instead"
            )
        _write_sheet(folder, args.round, nl, en)
        print(f"{len(ids)} entries rewritten from key.json: {folder / 'sheet.html'}")
        return
    if (folder / "key.json").exists():
        sys.exit(f"{folder} holds round {args.round} already: Pavlo may be rating it")
    exclude: set[str] = set()
    for key in (args.dir / "agreement").glob("round-*/key.json"):
        exclude |= set(json.loads(key.read_text(encoding="utf-8")))
    items = _items(args)
    rows = _load_jsonl(args.dir / "runs" / args.run / "translations.jsonl")
    ids = sheet.pick_sample(items, rows, n=args.n, seed=args.seed, exclude=exclude)
    nl, en = _round_entries(args.dir, args.run, ids, args.news_cache)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "key.json").write_text(json.dumps(ids, indent=1) + "\n", encoding="utf-8")
    (folder / "pairs.json").write_text(
        json.dumps({"run": args.run, "pairs": _pairs_of(nl, en)}, indent=1) + "\n",
        encoding="utf-8",
    )
    _write_sheet(folder, args.round, nl, en)
    by_id = {it.id: it for it in items}
    counts = Counter((by_id[i].source, by_id[i].bucket) for i in ids)
    print(f"{len(ids)} entries from runs/{args.run}, test half: {folder / 'sheet.html'}")
    for (source, bucket), n in sorted(counts.items()):
        print(f"  {source:10} {bucket:7} {n}")


def cmd_rater_label(args: argparse.Namespace) -> None:
    folder = _round_dir(args.dir, args.round)
    key = json.loads((folder / "key.json").read_text(encoding="utf-8"))
    run_name = json.loads((folder / "pairs.json").read_text(encoding="utf-8"))["run"]
    passes = args.passes.split(",")
    if len(passes) != 2:
        sys.exit("--passes takes exactly two rater names")
    run_dir = args.dir / "runs" / run_name
    a, b = ((p, judge.labels_of(run_dir / f"rater-{p}.jsonl")) for p in passes)
    ratings, split = judge.rater_label(key, a, b)
    label = {
        "round": args.round,
        "rater": args.rater,
        "passes": passes,
        "rule": "acceptable only when both passes say acceptable; not Pavlo's ratings",
        "disagreements": split,
        "ratings": ratings,
    }
    (folder / "pavlo.local.json").write_text(json.dumps(label, indent=1) + "\n", encoding="utf-8")
    yes = sum(r["acceptable"] for r in ratings)
    print(f"{yes} of {len(ratings)} acceptable; the passes split on {len(split)}")
    for d in split:
        print(f"  entry {d['n']} {d['id']}: {a[0]} {d[a[0]]}, {b[0]} {d[b[0]]}")


def _pass_labels(run_dir: Path, name: str) -> dict[str, bool] | None:
    """A pass's labels: its rater file, or (older passes) its judge file."""
    for path in (run_dir / f"rater-{name}.jsonl", run_dir / f"judge-{name}.jsonl"):
        if path.exists():
            return judge.labels_of(path)
    return None


def cmd_agree(args: argparse.Namespace) -> None:
    folder = _round_dir(args.dir, args.round)
    key = json.loads((folder / "key.json").read_text(encoding="utf-8"))
    made = json.loads((folder / "pairs.json").read_text(encoding="utf-8"))
    run_name = made["run"]
    nl, en = _round_entries(args.dir, run_name, key, args.news_cache)
    changed = _changed_entries(made, nl, en)
    if changed:
        sys.exit(
            f"runs/{run_name} no longer shows the English Pavlo rated (entry "
            f"{', '.join(changed)}): judge a separately named run, or make a new round"
        )
    answers = json.loads((folder / "pavlo.local.json").read_text(encoding="utf-8"))
    pavlo = judge.pavlo_labels(answers, key)
    tracked = {
        **answers,
        "ratings": [
            {**r, "note": None if judge.is_news(key[r["n"] - 1]) else r.get("note")}
            for r in sorted(answers["ratings"], key=lambda r: r["n"])
        ],
    }
    (folder / "pavlo.json").write_text(json.dumps(tracked, indent=1) + "\n", encoding="utf-8")
    # A stand-in rater names itself ("rater") and the judge passes its labels came from
    # ("passes"); those passes are not judges of the round.
    passes = answers.get("passes", [])
    wanted = set(args.judges.split(",")) if args.judges else None
    # The passes of a superseded label (kept in superseded-*/) are not judges either.
    old = set()
    for path in folder.glob("superseded-*/pavlo.json"):
        old |= set(json.loads(path.read_text(encoding="utf-8")).get("passes", []))
    run_dir = args.dir / "runs" / run_name
    labels = {}
    for path in sorted(run_dir.glob("judge-*.jsonl")):
        name = path.stem.removeprefix("judge-")
        if (wanted is not None and name not in wanted) or (wanted is None and name in old):
            continue
        on_sheet = {i: v for i, v in judge.labels_of(path).items() if i in pavlo}
        if on_sheet:
            labels[name] = on_sheet
    if wanted is not None and set(labels) != wanted:
        sys.exit(f"no labels on the round for {', '.join(sorted(wanted - set(labels)))}")
    judges = {n: judge.agreement(v, pavlo) for n, v in labels.items() if n not in passes}
    names = sorted(judges)
    pairs = {
        f"{a}|{b}": judge.agreement(labels[a], labels[b])
        for k, a in enumerate(names)
        for b in names[k + 1 :]
    }
    machine = {}
    for record in sorted((args.dir / "runs" / run_name).glob("run-*.json")):
        meta = json.loads(record.read_text(encoding="utf-8"))
        machine[record.stem] = {k: meta.get(k) for k in ("cpu", "compute_type", "ct2_env")}
    out = {
        "round": args.round,
        "run": run_name,
        "rater": answers.get("rater", "pavlo"),
        "rubric": judge.RUBRIC_VERSION,
        "rated": len(pavlo),
        "machine": machine,
        "judges": judges,
        "judge_pairs": pairs,
    }
    if passes:
        out["passes"] = {"judges": passes}
        both = [_pass_labels(run_dir, p) for p in passes]
        if len(passes) == 2 and both[0] is not None and both[1] is not None:
            a, b = ({i: v for i, v in x.items() if i in pavlo} for x in both)
            out["passes"]["agreement"] = judge.agreement(a, b)
    text = json.dumps(out, indent=2) + "\n"
    (folder / "agreement.json").write_text(text, encoding="utf-8")
    print(text, end="")


def _batched(fn, texts: list, size: int = run.BATCH_SIZE) -> list:
    out: list = []
    for k in range(0, len(texts), size):
        out.extend(fn(texts[k : k + size]))
    return out


def cmd_checks(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.mt_checks import CheckInput
    from vuurtoren_nlp.translate import MtEngine, clean_output, clean_source, get_engine

    setting = SETTINGS[args.run]
    run_dir = args.dir / "runs" / setting.name
    items = _items(args)
    paras = testset.load_paragraphs(args.dir / "paragraphs.jsonl", items, args.news_cache)
    english = {r["id"]: r["mt"] for r in _load_jsonl(run_dir / "translations.jsonl")}
    verdicts = {
        r["id"]: r["acceptable"] for r in _load_jsonl(run_dir / f"judge-{args.judge}.jsonl")
    }
    items = [it for it in items if it.id in english and it.id in verdicts]
    engine = get_engine()
    sources = [clean_source(it.nl) for it in items]
    texts = [english[it.id] for it in items]
    res = _batched(lambda b: engine.translate_attention(b, setting.decode), sources)
    res_differs = sum(
        1 for r, en in zip(res, texts, strict=True) if clean_output(r.translation) != en
    )

    # The other reading: the sentence alone when the run reads context, else the context English.
    context_shipped = setting.context != "none"
    other_setting = SETTINGS["baseline"] if context_shipped else SETTINGS[args.other]
    computed = {r["id"]: r["mt"] for r in run.run_setting(engine, items, paras, other_setting)}
    committed_path = args.dir / "runs" / other_setting.name / "translations.jsonl"
    committed = (
        {r["id"]: r["mt"] for r in _load_jsonl(committed_path)} if committed_path.exists() else {}
    )
    other = {it.id: committed.get(it.id, computed[it.id]) for it in items}
    other_note = {
        "setting": other_setting.name,
        "from_committed_run": sum(1 for it in items if it.id in committed),
        "computed_here_unjudged": sum(1 for it in items if it.id not in committed),
        "committed_differs_from_recomputed": sum(
            1 for i, en in committed.items() if i in computed and computed[i] != en
        ),
    }

    back_dir = os.environ.get("VUURTOREN_MT_EN_NL_DIR", "").strip()
    back: list[str | None] = [None] * len(items)
    back_note: dict = {"measured": False}
    if back_dir:
        back_engine = MtEngine(Path(back_dir))
        back = [clean_output(b) for b in _batched(lambda b: back_engine.translate(b), texts)]
        back_note = {
            "measured": True,
            "model": Path(back_dir).name,
            "files": run.machine_record(back_engine, setting, Path(back_dir))["model"]["files"],
        }

    rows = [
        checks_eval.Row(
            id=it.id,
            split=it.split,
            bad=not verdicts[it.id],
            inp=CheckInput(it.nl, en, res=r, alone=other[it.id], back=b),
        )
        for it, en, r, b in zip(items, texts, res, back, strict=True)
    ]
    grids = {n: g for n, g in checks_eval.GRIDS.items() if n != "round_trip" or back_dir}
    fits = {n: checks_eval.fit(rows, n, g) for n, g in grids.items()}
    out = args.dir / "checks"
    out.mkdir(parents=True, exist_ok=True)

    def counts(split: str) -> dict:
        part = [r for r in rows if r.split == split]
        return {"n": len(part), "bad": sum(r.bad for r in part)}

    fit_doc = {
        "run": setting.name,
        "judge": args.judge,
        "fitted_on": "build",
        "max_false": checks_eval.MAX_FALSE,
        "halves": {"build": counts("build"), "test": counts("test")},
        "inputs": {
            "translation": f"runs/{setting.name} mt (the model's cleaned output)",
            "attention": "translate_attention of clean_source(nl), the run's decode",
            "attention_translation_differs": res_differs,
            "readings_other": other_note,
            "round_trip": back_note,
        },
        "grids": grids,
        "checks": fits,
    }
    (out / "fit.json").write_text(json.dumps(fit_doc, indent=2) + "\n", encoding="utf-8")

    flags = {n: checks_eval.flag_of(n, f["params"]) for n, f in fits.items() if f is not None}
    got = checks_eval.decide(rows, flags, context_shipped=context_shipped)
    scores_doc = {
        "run": setting.name,
        "judge": args.judge,
        "scored_on": "test",
        "rule": {
            "max_false": checks_eval.MAX_FALSE,
            "min_recall": checks_eval.MIN_RECALL,
            "max_union_false": checks_eval.MAX_UNION_FALSE,
            "round_trip_gain": checks_eval.ROUND_TRIP_GAIN,
            "readings_needs_context": True,
        },
        "context_shipped": context_shipped,
        "checks": {
            n: None
            if fits[n] is None
            else {
                "params": fits[n]["params"],
                "test": got["scores"][n],
                "passes": n in got["passing"],
                "kept": n in got["kept"],
            }
            for n in fits
        },
        "round_trip_measured": bool(back_dir),
        "passing": got["passing"],
        "dropped": got["dropped"],
        "kept": got["kept"],
        "union": got["union"],
        "round_trip_gain": got["round_trip_gain"],
    }
    (out / "scores.json").write_text(json.dumps(scores_doc, indent=2) + "\n", encoding="utf-8")
    for n, f in fits.items():
        s = got["scores"].get(n)
        line = (
            "no grid point under the limit on build"
            if f is None
            else (f"{f['params']} test recall {s['recall']:.3f} false {s['false_rate']:.3f}")
        )
        print(f"{n:10} {line}")
    print("kept:", got["kept"], "union:", got["union"])


# Kept checks that read only the Dutch and the English, so they run on AI English as well.
TEXT_CHECKS = ("plausible", "length", "repeat")


def cmd_ai(args: argparse.Namespace) -> None:
    from vuurtoren_nlp.mt_checks import CHECKS, CheckInput, Thresholds

    scores = json.loads((args.dir / "checks" / "scores.json").read_text(encoding="utf-8"))
    kept: list[str] = scores["kept"]
    other = [n for n in kept if n not in TEXT_CHECKS]
    if other:
        sys.exit(f"kept checks {other} need the model's attention, context or round trip")
    ths = {n: Thresholds(**scores["checks"][n]["params"]) for n in kept}

    def is_flagged(it: testset.Item, en: str) -> bool:
        return any(CHECKS[n](CheckInput(it.nl, en), ths[n]) for n in kept)

    run_dir = args.dir / "runs" / scores["run"]
    items = _items(args)
    by_id = {it.id: it for it in items}
    rows = {r["id"]: r for r in _load_jsonl(run_dir / "translations.jsonl")}
    flagged = ai_english.flagged_ids(items, rows, is_flagged)
    out = args.dir / "ai" / args.model
    english_path = out / "english.jsonl"
    job = args.dir / "ai-jobs" / args.job

    if args.merge:
        print(json.dumps(judge.merge_translate_job(job, english_path, args.model), indent=2))
        cands = [
            judge.Candidate(f"ai/{args.model}", r["id"], by_id[r["id"]].nl, r["en"])
            for r in _load_jsonl(english_path)
        ]
        cache = judge.JudgeCache(args.dir / "judge-cache.jsonl")
        judge_job = args.dir / "judging" / f"{args.job}-judge"
        judge.write_judge_job(judge_job, cands, args.judges.split(","), cache)
        for p in sorted(judge_job.glob("*/prompt-*.txt")):
            print(f"  {p}")
        return
    if flagged and not english_path.exists():
        if os.environ.get("MT_AI_API_KEY"):
            sys.exit("MT_AI_API_KEY is set, but this plan takes the AI English from a subagent")
        judge.write_translate_job(job, [by_id[i] for i in flagged])
        print(f"{len(flagged)} flagged sentences; translate job in {job}")
        for p in sorted(job.glob("prompt-*.txt")):
            print(f"  {p}")
        return

    def verdicts(path: Path) -> dict[str, judge.Verdict]:
        return {r["id"]: judge._verdict(r) for r in _load_jsonl(path)} if path.exists() else {}

    offline = verdicts(run_dir / f"judge-{scores['judge']}.jsonl")
    ai_en = {r["id"]: r["en"] for r in _load_jsonl(english_path)} if flagged else {}
    ai_verdicts = verdicts(out / f"judge-{scores['judge']}.jsonl")
    if flagged and not ai_verdicts:
        sys.exit(f"judge the AI English first: judge-merge --job {args.job}-judge")
    ai_flagged = {i for i, en in ai_en.items() if not en or is_flagged(by_id[i], en)}
    empty = {i for i in flagged if rows[i].get("rejected") or not rows[i]["en"]}
    summary = {
        "model": args.model,
        "via": judge.VIA,
        "run": scores["run"],
        "judge": scores["judge"],
        "kept": kept,
        "scope": "test half, and every Vuurtoren article sentence",
        "flagged_ids": flagged,
        **ai_english.summarize_ai(items, offline, flagged, ai_en, ai_verdicts, ai_flagged, empty),
    }
    if not flagged:
        summary["note"] = (
            "No check was kept and the model rejected no sentence in scope, so no sentence "
            "goes to the AI and the English shown is the offline English."
        )
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


def _news_cache_arg(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--news-cache",
        type=Path,
        help="folder of the news day files (default: <dir>/sources/news); never committed",
    )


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
    r.add_argument(
        "--paired",
        action="store_true",
        help="time the baseline, then the setting, back-to-back; writes paired-<split>.json "
        "(the baseline's rows are not written)",
    )
    _news_cache_arg(r)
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
    jb.add_argument(
        "--rater",
        action="store_true",
        help="rater batches: the sheet's acceptable call as the rater's own, no scores",
    )
    jb.add_argument("--size", type=int, default=judge.BATCH_SIZE)
    jb.add_argument("--seed", type=int, default=judge.SEED)
    jb.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(jb)
    jb.set_defaults(func=cmd_judge_batch)
    jm = sub.add_parser("judge-merge", help="merge the judges' answer files into the runs")
    jm.add_argument("--job", required=True)
    jm.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(jm)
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
    sh.add_argument(
        "--rewrite",
        action="store_true",
        help="rebuild sheet.html from the round's key.json and pairs.json (same entries)",
    )
    sh.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(sh)
    sh.set_defaults(func=cmd_sheet)
    ag = sub.add_parser("agree", help="each judge against Pavlo's answers for a round")
    ag.add_argument("--round", type=int, required=True)
    ag.add_argument(
        "--judges", help="comma-separated judges to check (default: every judge file of the run)"
    )
    ag.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(ag)
    ag.set_defaults(func=cmd_agree)
    rl = sub.add_parser(
        "rater-label", help="a round's label from two rater passes (both must say acceptable)"
    )
    rl.add_argument("--round", type=int, required=True)
    rl.add_argument("--passes", required=True, help="the two rater names, comma-separated")
    rl.add_argument("--rater", required=True, help="who the label comes from, as recorded")
    rl.add_argument("--dir", type=Path, default=MEASUREMENTS)
    rl.set_defaults(func=cmd_rater_label)
    ck = sub.add_parser("checks", help="fit the checks on build, score them on test")
    ck.add_argument("--run", required=True, choices=sorted(SETTINGS), help="the Gate 2 winner")
    ck.add_argument("--judge", default="sonnet-5-5", help="whose acceptable call is the label")
    ck.add_argument(
        "--other",
        default="ctx-prev",
        choices=sorted(SETTINGS),
        help="the context setting whose English is the other reading (run without context)",
    )
    ck.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(ck)
    ck.set_defaults(func=cmd_checks)
    ai = sub.add_parser("ai", help="AI English for flagged sentences, judged; the summary")
    ai.add_argument("--model", default="sonnet-5-5", help="the AI's name with its version")
    ai.add_argument(
        "--job",
        default="ai-1",
        help="translate job under ai-jobs/; its judge job: judging/<job>-judge",
    )
    ai.add_argument(
        "--merge",
        action="store_true",
        help="merge the translate job's answers into english.jsonl and write its judge job",
    )
    ai.add_argument("--judges", default="sonnet-5-5", help="judges of the AI English")
    ai.add_argument("--dir", type=Path, default=MEASUREMENTS)
    _news_cache_arg(ai)
    ai.set_defaults(func=cmd_ai)
    args = ap.parse_args(argv)
    try:
        args.func(args)
    except testset.NewsCacheMissing as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
