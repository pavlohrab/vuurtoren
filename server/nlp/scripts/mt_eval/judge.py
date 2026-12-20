"""The judging protocol. No API is called: judges are Claude Code subagents that the
controller dispatches, one batch file each.

A judging job is a folder ``judging/<job>/``: ``batch-NNN.json`` (blind items: an opaque id,
the Dutch, one English), ``prompt-NNN-<judge>.txt`` (the text the controller passes to the
subagent verbatim), ``answer-NNN-<judge>.json`` (written by the subagent), ``key.json``
(which run and item each blind id stands for; never named to a judge) and ``job.json``.
Valid answers go into ``judge-cache.jsonl`` (verdicts by judge, rubric version and a hash of
the Dutch and English) and from there, per item, into ``<target>/judge-<judge>.jsonl`` and
``<target>/summary-<judge>.json``.

The stand-in AI English is made the same way (``write_translate_job``,
``merge_translate_job``) by a translating subagent."""

from __future__ import annotations

import hashlib
import json
import random
import re
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, NamedTuple, TypedDict

from mt_eval.testset import Item

RUBRIC_VERSION = 1
RUBRIC = """\
You rate English translations of Dutch sentences. Each item is one Dutch sentence and one \
English translation of it. Rate every item on its own, from its Dutch and its English alone.
Give three scores from 1 to 5.
complete: 5 nothing left out or added; 4 one small word missing or added, meaning unchanged; \
3 a phrase missing or added; 2 a clause missing or added; 1 most of the sentence missing, or \
text repeated or invented.
meaning: 5 every part means what the Dutch means; 4 a small shift that would not mislead a \
reader; 3 one part wrong; 2 several parts wrong; 1 the meaning is lost.
natural: 5 natural English; 4 slightly stiff; 3 awkward but clear; 2 hard to read; 1 not \
English (garbled, Dutch or invented words).
acceptable: true when complete is 4 or 5, meaning is 4 or 5 and natural is 3, 4 or 5; false \
otherwise.
reason: one short sentence on the main problem, or on why the translation is fine."""

BATCH_SIZE = 25
SEED = 20261220
SCORES = ("complete", "meaning", "natural")
VERDICT_KEYS = frozenset({"id", *SCORES, "acceptable", "reason"})
AGREEMENT_TARGET = 0.85
VIA = "claude-code-subagent"
_JUDGE_NAME = re.compile(r"^[a-z0-9-]+$")


class Verdict(TypedDict):
    complete: int
    meaning: int
    natural: int
    acceptable: bool
    reason: str


NO_TRANSLATION: Verdict = {
    "complete": 1,
    "meaning": 1,
    "natural": 1,
    "acceptable": False,
    "reason": "No translation.",
}


class Candidate(NamedTuple):
    """One English to judge: ``target`` is the folder its verdicts go to, relative to the
    measurements folder (``runs/<setting>`` or ``refs``)."""

    target: str
    id: str
    nl: str
    en: str


class AnswerError(ValueError):
    """An answer file that breaks the shape; ``problems`` lists every fault found."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = problems


def acceptable(v: Verdict) -> bool:
    return v["complete"] >= 4 and v["meaning"] >= 4 and v["natural"] >= 3


def pair_key(nl: str, en: str) -> str:
    return hashlib.sha256(f"{nl}\n{en}".encode()).hexdigest()


def run_candidates(
    target: str, items: Iterable[Item], rows: Iterable[dict[str, Any]]
) -> list[Candidate]:
    """The English a run shows (``en`` of ``translations.jsonl``) for each of ``items``."""
    by_id = {r["id"]: r for r in rows}
    return [Candidate(target, it.id, it.nl, by_id[it.id]["en"]) for it in items if it.id in by_id]


def ref_candidates(items: Iterable[Item]) -> list[Candidate]:
    """Human reference English (Tatoeba, starter), to check that the judge passes it."""
    return [
        Candidate("refs", it.id, it.nl, it.ref_en)
        for it in items
        if it.ref_kind == "human" and it.ref_en
    ]


class JudgeCache:
    """Verdicts by (judge, rubric version, pair hash), one JSON line each. It holds no Dutch
    or English, so it can be committed."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.rows: dict[tuple[str, int, str], Verdict] = {}
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                r = json.loads(line)
                self.rows[(r["judge"], r["rubric"], r["pair"])] = _verdict(r)

    def get(self, judge: str, pair: str) -> Verdict | None:
        return self.rows.get((judge, RUBRIC_VERSION, pair))

    def put(self, judge: str, pair: str, v: Verdict) -> None:
        self.rows[(judge, RUBRIC_VERSION, pair)] = v

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        lines = [
            json.dumps({"judge": j, "rubric": r, "pair": p, **v}, ensure_ascii=False)
            for (j, r, p), v in self.rows.items()
        ]
        self.path.write_text("".join(line + "\n" for line in lines), encoding="utf-8")


def _verdict(r: dict[str, Any]) -> Verdict:
    return {
        "complete": r["complete"],
        "meaning": r["meaning"],
        "natural": r["natural"],
        "acceptable": r["acceptable"],
        "reason": r["reason"],
    }


def _new_job(job_dir: Path, meta: dict[str, Any]) -> None:
    if (job_dir / "job.json").exists():
        raise FileExistsError(f"{job_dir} holds a job already: pick another name")
    job_dir.mkdir(parents=True, exist_ok=True)
    meta["created"] = datetime.now(UTC).isoformat(timespec="seconds")
    (job_dir / "job.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def _write_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def write_judge_job(
    job_dir: Path,
    candidates: Sequence[Candidate],
    judges: Sequence[str],
    cache: JudgeCache,
    size: int = BATCH_SIZE,
    seed: int = SEED,
) -> list[Path]:
    """Write the batches for ``judges`` and return their paths. Each distinct (Dutch,
    English) pair is sent once, whatever run it came from; a pair every judge has a verdict
    for under this rubric is not sent; an empty English is not sent (it scores
    :data:`NO_TRANSLATION`). Pairs are shuffled with ``seed`` and get opaque ids."""
    for name in judges:
        if not _JUDGE_NAME.match(name):
            raise ValueError(f"judge name {name!r}: lower-case letters, digits and '-' only")
    _new_job(
        job_dir,
        {
            "kind": "judge",
            "rubric": RUBRIC_VERSION,
            "judges": list(judges),
            "seed": seed,
            "size": size,
        },
    )
    pairs: dict[str, tuple[str, str]] = {}
    for c in candidates:
        key = pair_key(c.nl, c.en)
        if c.en and key not in pairs and any(cache.get(j, key) is None for j in judges):
            pairs[key] = (c.nl, c.en)
    order = list(pairs)
    random.Random(seed).shuffle(order)
    width = max(3, len(str(len(order))))
    blind = {f"x{k + 1:0{width}d}": key for k, key in enumerate(order)}
    _write_json(
        job_dir / "key.json",
        {
            "blind": blind,
            "candidates": [
                {"target": c.target, "id": c.id, "pair": pair_key(c.nl, c.en) if c.en else None}
                for c in candidates
            ],
        },
    )
    paths: list[Path] = []
    ids = list(blind)
    for b in range(0, len(ids), size):
        n = f"{b // size + 1:03d}"
        path = job_dir / f"batch-{n}.json"
        items = [
            {"id": i, "nl": pairs[blind[i]][0], "en": pairs[blind[i]][1]} for i in ids[b : b + size]
        ]
        _write_json(path, {"batch": path.stem, "rubric": RUBRIC_VERSION, "items": items})
        for name in judges:
            answer = job_dir / f"answer-{n}-{name}.json"
            (job_dir / f"prompt-{n}-{name}.txt").write_text(
                judge_prompt(path, answer), encoding="utf-8"
            )
        paths.append(path)
    return paths


def judge_prompt(batch: Path, answer: Path) -> str:
    """What a judge subagent is told: the rubric, the batch to read, the answer to write."""
    return f"""\
You judge translations for a measurement. Judge every item of one batch file by the rubric \
below and write your judgments to one answer file.

Rubric (version {RUBRIC_VERSION}):
{RUBRIC}

Batch file: {batch.resolve()}
It is a JSON object whose "items" list holds, for each item, an "id", a Dutch sentence ("nl") \
and an English translation ("en"). Read only this file: do not open other files in its \
folder, do not search, and do not run code.

Answer file: {answer.resolve()}
Write it with your file-writing tool. It holds one JSON object and nothing else:
{{"judgments": [{{"id": "<id>", "complete": n, "meaning": n, "natural": n, \
"acceptable": true or false, "reason": "<one short sentence>"}}]}}
Give exactly one judgment for every id in the batch and no other ids. Scores are whole \
numbers from 1 to 5. "acceptable" follows the rule in the rubric. The reason is one line.
When the file is written, reply with only: done
"""


def _check_keys(entry: Any, keys: frozenset[str], where: str, problems: list[str]) -> bool:
    if not isinstance(entry, dict):
        problems.append(f"{where}: not an object")
        return False
    if set(entry) != keys:
        problems.append(f"{where}: keys {sorted(entry)} must be {sorted(keys)}")
        return False
    return True


def _check_ids(seen: list[str], ids: Sequence[str], problems: list[str]) -> None:
    known = set(ids)
    for i in sorted({i for i in seen if seen.count(i) > 1}):
        problems.append(f"{i}: answered twice")
    for i in sorted(set(seen) - known):
        problems.append(f"{i}: unknown id")
    for i in [i for i in ids if i not in seen]:
        problems.append(f"{i}: missing")


def _entries(data: Any, top: str, problems: list[str]) -> list[Any]:
    if not isinstance(data, dict) or set(data) != {top} or not isinstance(data[top], list):
        problems.append(f'top level: must be {{"{top}": [...]}} and nothing else')
        return []
    return data[top]


def validate_answer(data: Any, ids: Sequence[str]) -> dict[str, Verdict]:
    """The verdicts of one answer file, by blind id. Raises :class:`AnswerError` unless it
    is ``{"judgments": [...]}`` with one entry per id of the batch, no other id, exactly
    the keys of a verdict, whole-number scores 1 to 5, ``acceptable`` a boolean that
    follows the rubric's rule, and a one-line reason."""
    problems: list[str] = []
    out: dict[str, Verdict] = {}
    seen: list[str] = []
    for k, e in enumerate(_entries(data, "judgments", problems)):
        if not _check_keys(e, VERDICT_KEYS, f"entry {k}", problems):
            continue
        i = e["id"]
        seen.append(i)
        ok = True
        for s in SCORES:
            v = e[s]
            if type(v) is not int or not 1 <= v <= 5:
                problems.append(f"{i}: {s} {v!r} is not a whole number from 1 to 5")
                ok = False
        if type(e["acceptable"]) is not bool:
            problems.append(f"{i}: acceptable {e['acceptable']!r} is not true or false")
            ok = False
        elif ok and e["acceptable"] != acceptable(e):
            problems.append(f"{i}: acceptable {e['acceptable']} breaks the rubric's rule")
            ok = False
        r = e["reason"]
        if not isinstance(r, str) or not r.strip() or "\n" in r:
            problems.append(f"{i}: reason must be one non-empty line")
            ok = False
        if ok:
            out[i] = _verdict(e)
    _check_ids(seen, ids, problems)
    if problems:
        raise AnswerError(problems)
    return out


def _read_answer(path: Path, ids: Sequence[str], validate: Any) -> Any:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise AnswerError([f"not JSON: {e}"]) from e
    return validate(data, ids)


def _batches(job_dir: Path) -> list[tuple[str, Path, list[str]]]:
    out = []
    for path in sorted(job_dir.glob("batch-*.json")):
        ids = [it["id"] for it in json.loads(path.read_text(encoding="utf-8"))["items"]]
        out.append((path.stem.removeprefix("batch-"), path, ids))
    return out


def _merge_jsonl(path: Path, rows: Iterable[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Rows of ``path`` by id, updated with ``rows`` (written back)."""
    kept: dict[str, dict[str, Any]] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            kept[r["id"]] = r
    kept.update((r["id"], r) for r in rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in kept.values()), encoding="utf-8"
    )
    return kept


def merge_judge_job(
    job_dir: Path, root: Path, cache: JudgeCache, items: Sequence[Item]
) -> dict[str, dict[str, Any]]:
    """Read every judge's answers, put the valid ones in ``cache`` (saved), and write each
    target's ``judge-<judge>.jsonl`` (merged by id, with the judge and rubric version) and
    ``summary-<judge>.json``. Returns, per judge, the batches ``merged``, ``invalid`` (with
    their problems) and ``missing``; an invalid batch adds nothing."""
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    key = json.loads((job_dir / "key.json").read_text(encoding="utf-8"))
    by_id = {it.id: it for it in items}
    report: dict[str, dict[str, Any]] = {}
    for name in job["judges"]:
        merged, invalid, missing = [], {}, []
        for n, batch, ids in _batches(job_dir):
            answer = job_dir / f"answer-{n}-{name}.json"
            if not answer.exists():
                missing.append(batch.stem)
                continue
            try:
                verdicts = _read_answer(answer, ids, validate_answer)
            except AnswerError as e:
                invalid[batch.stem] = e.problems
                continue
            for i, v in verdicts.items():
                cache.put(name, key["blind"][i], v)
            merged.append(batch.stem)
        report[name] = {"merged": merged, "invalid": invalid, "missing": missing}
        targets: dict[str, list[dict[str, Any]]] = {}
        for c in key["candidates"]:
            targets.setdefault(c["target"], []).append(c)
        for target, cands in targets.items():
            out = []
            for c in cands:
                v = NO_TRANSLATION if c["pair"] is None else cache.get(name, c["pair"])
                if v is not None:
                    out.append({"id": c["id"], "judge": name, "rubric": RUBRIC_VERSION, **v})
            tdir = root / target
            kept = _merge_jsonl(tdir / f"judge-{name}.jsonl", out)
            wanted = set(kept) | {c["id"] for c in cands}
            rows_path = tdir / "translations.jsonl"
            rows = (
                [json.loads(x) for x in rows_path.read_text(encoding="utf-8").splitlines()]
                if rows_path.exists()
                else None
            )
            verdicts = {i: _verdict(r) for i, r in kept.items() if r["rubric"] == RUBRIC_VERSION}
            summary = summarize([by_id[i] for i in by_id if i in wanted], rows, verdicts)
            summary.update(judge=name, rubric=RUBRIC_VERSION)
            (tdir / f"summary-{name}.json").write_text(
                json.dumps(summary, indent=2) + "\n", encoding="utf-8"
            )
    cache.save()
    return report


def _block(
    items: Sequence[Item], rejected: set[str], verdicts: dict[str, Verdict]
) -> dict[str, Any]:
    judged = [verdicts[it.id] for it in items if it.id in verdicts]
    return {
        "n": len(items),
        "judged": len(judged),
        "missing": len(items) - len(judged),
        "acceptable": round(sum(acceptable(v) for v in judged) / len(judged), 4)
        if judged
        else None,
        "mean_min": (
            round(
                sum(min(v["complete"], v["meaning"], v["natural"]) for v in judged) / len(judged), 4
            )
            if judged
            else None
        ),
        "complete_le_2": sum(v["complete"] <= 2 for v in judged),
        "rejected": sum(it.id in rejected for it in items),
    }


def summarize(
    items: Sequence[Item], rows: Iterable[dict[str, Any]] | None, verdicts: dict[str, Verdict]
) -> dict[str, Any]:
    """Acceptable share and mean of the lowest score (over judged items), items with
    ``complete <= 2``, rejected items (from the run's rows), and items not yet judged: for
    all items, per half, source, length band and level, and for the Vuurtoren article
    (sources ``vuurtoren`` and ``pavlo``) on its own."""
    rejected = {r["id"] for r in rows or () if r.get("rejected")}

    def per(attr: str) -> dict[str, Any]:
        groups: dict[str, list[Item]] = {}
        for it in items:
            value = getattr(it, attr)
            groups.setdefault("none" if value is None else str(value), []).append(it)
        return {k: _block(g, rejected, verdicts) for k, g in sorted(groups.items())}

    return {
        "all": _block(items, rejected, verdicts),
        "vuurtoren": _block(
            [it for it in items if it.source in ("vuurtoren", "pavlo")], rejected, verdicts
        ),
        "by_split": per("split"),
        "by_source": per("source"),
        "by_bucket": per("bucket"),
        "by_level": per("level"),
    }


def agreement(a: dict[str, bool], b: dict[str, bool]) -> dict[str, Any]:
    """Agreement on acceptable or not over the ids both label: rate, Cohen's kappa, the
    confusion counts, and whether the rate meets :data:`AGREEMENT_TARGET`."""
    ids = [i for i in a if i in b]
    n = len(ids)
    conf = {
        "both_yes": sum(a[i] and b[i] for i in ids),
        "both_no": sum(not a[i] and not b[i] for i in ids),
        "a_yes_b_no": sum(a[i] and not b[i] for i in ids),
        "a_no_b_yes": sum(not a[i] and b[i] for i in ids),
    }
    agree = conf["both_yes"] + conf["both_no"]
    rate = agree / n if n else 0.0
    pa = (conf["both_yes"] + conf["a_yes_b_no"]) / n if n else 0.0
    pb = (conf["both_yes"] + conf["a_no_b_yes"]) / n if n else 0.0
    pe = pa * pb + (1 - pa) * (1 - pb)
    kappa = 1.0 if pe == 1 else (rate - pe) / (1 - pe)
    return {
        "n": n,
        "agree": agree,
        "rate": round(rate, 4),
        "kappa": round(kappa, 4),
        "confusion": conf,
        "passed": n > 0 and rate >= AGREEMENT_TARGET,
    }


def labels_of(path: Path) -> dict[str, bool]:
    """Acceptable or not by item id, from a ``judge-<judge>.jsonl`` or an ``{id: bool}``
    JSON file."""
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".jsonl":
        rows = [json.loads(x) for x in text.splitlines()]
        return {r["id"]: r["acceptable"] for r in rows if r["rubric"] == RUBRIC_VERSION}
    return {str(k): bool(v) for k, v in json.loads(text).items()}


def pavlo_labels(sheet: dict[str, Any], key: Sequence[str]) -> dict[str, bool]:
    """Pavlo's blind sheet answers (``{round, ratings: [{n, acceptable, note}]}``) by item
    id; ``key[n - 1]`` is the id of entry ``n``."""
    return {key[r["n"] - 1]: bool(r["acceptable"]) for r in sheet["ratings"]}


# The stand-in AI English, made by a translating subagent (not used yet).


def write_translate_job(job_dir: Path, items: Sequence[Item], size: int = BATCH_SIZE) -> list[Path]:
    """Batches of Dutch sentences to translate, in reading order (a document's sentences
    together), with ``prompt-NNN.txt`` for the subagent."""
    _new_job(job_dir, {"kind": "translate", "size": size})
    ordered = sorted(
        items, key=lambda it: (it.doc is None, it.doc or "", it.para or 0, it.idx or 0, it.id)
    )
    paths: list[Path] = []
    for b in range(0, len(ordered), size):
        n = f"{b // size + 1:03d}"
        path = job_dir / f"batch-{n}.json"
        _write_json(
            path,
            {
                "batch": path.stem,
                "items": [{"id": it.id, "nl": it.nl} for it in ordered[b : b + size]],
            },
        )
        (job_dir / f"prompt-{n}.txt").write_text(
            translate_prompt(path, job_dir / f"answer-{n}.json"), encoding="utf-8"
        )
        paths.append(path)
    return paths


def translate_prompt(batch: Path, answer: Path) -> str:
    return f"""\
Translate Dutch sentences into English for a measurement.

Batch file: {batch.resolve()}
It is a JSON object whose "items" list holds, for each item, an "id" and a Dutch sentence \
("nl"). Sentences of one text come in reading order. Read only this file.

Translate each sentence into natural English. Keep everything the Dutch says and add \
nothing. Translate the sentence only: no notes or alternatives.

Answer file: {answer.resolve()}
Write it with your file-writing tool. It holds one JSON object and nothing else:
{{"translations": [{{"id": "<id>", "en": "<English>"}}]}}
Give exactly one translation for every id in the batch and no other ids.
When the file is written, reply with only: done
"""


def validate_translations(data: Any, ids: Sequence[str]) -> dict[str, str]:
    """The English of one answer file by id; :class:`AnswerError` unless it is
    ``{"translations": [{id, en}, ...]}`` with one non-empty English per id and no other."""
    problems: list[str] = []
    out: dict[str, str] = {}
    seen: list[str] = []
    for k, e in enumerate(_entries(data, "translations", problems)):
        if not _check_keys(e, frozenset({"id", "en"}), f"entry {k}", problems):
            continue
        seen.append(e["id"])
        if not isinstance(e["en"], str) or not e["en"].strip():
            problems.append(f"{e['id']}: en must be non-empty text")
        else:
            out[e["id"]] = e["en"].strip()
    _check_ids(seen, ids, problems)
    if problems:
        raise AnswerError(problems)
    return out


def merge_translate_job(job_dir: Path, out_path: Path, model: str) -> dict[str, Any]:
    """Merge the valid answers into ``out_path`` (rows ``{id, en, model, via}``, by id)."""
    merged, invalid, missing = [], {}, []
    rows: list[dict[str, Any]] = []
    for n, batch, ids in _batches(job_dir):
        answer = job_dir / f"answer-{n}.json"
        if not answer.exists():
            missing.append(batch.stem)
            continue
        try:
            english = _read_answer(answer, ids, validate_translations)
        except AnswerError as e:
            invalid[batch.stem] = e.problems
            continue
        rows += [{"id": i, "en": english[i], "model": model, "via": VIA} for i in ids]
        merged.append(batch.stem)
    if rows:
        _merge_jsonl(out_path, rows)
    return {"merged": merged, "invalid": invalid, "missing": missing}
