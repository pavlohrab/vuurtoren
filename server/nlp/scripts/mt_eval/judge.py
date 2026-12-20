"""The judging protocol. No API is called: judges are Claude Code subagents that the
controller dispatches, one batch file each.

A judging job is a folder ``judging/<job>/`` holding ``job.json`` and ``key.json`` (which run
and item each blind id stands for), read by the controller only, and one folder per judge,
``judging/<job>/<judge>/``: ``batch-NNN.json`` (blind items: an opaque id, the Dutch, one
English), ``prompt-NNN.txt`` (the text the controller passes to the subagent verbatim) and
``answer-NNN.json`` (written by the subagent). Each judge gets only the pairs it has not
judged. Valid answers go into ``judge-cache.jsonl`` (verdicts by judge, rubric version and a
hash of the Dutch and English; the first verdict stands) and from there, per item, into
``<target>/judge-<judge>.jsonl`` and ``<target>/summary-<judge>.json``. Reasons given for news
items stay out of those committed files, in the local ``judge-reasons.local.jsonl``.

A rater job (``write_rater_job``) asks instead for the sheet's acceptable call as the
rater's own, with an optional note and no scores; its calls go to
``<target>/rater-<rater>.jsonl``, not to the cache.

The stand-in AI English is made with the app's own ``translateSentences`` prompt by a
translating subagent (``write_translate_job``, ``merge_translate_job``)."""

from __future__ import annotations

import hashlib
import json
import random
import re
from collections.abc import Callable, Iterable, Sequence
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
LOCAL_REASONS = "judge-reasons.local.jsonl"
TRANSLATE_BATCH = 40
# Copied from packages/ai/src/tasks.ts, translateSentences (a test holds the two equal).
APP_TRANSLATE_SYSTEM = (
    "Translate each numbered Dutch sentence into natural, faithful English. Keep the meaning "
    "and stay close to the Dutch where English allows; do not add or explain anything. "
    "Answer with the same numbered list: one line per sentence, `N. translation`."
)
_NUMBERED = re.compile(r"^\s*(\d+)[.)]\s*(.+?)\s*$")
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
    """Verdicts by (judge, rubric version, pair hash), one JSON line each, with no sentence
    text (reasons may quote words of non-news items), so it can be committed. The first
    verdict for a key stands: a later one is dropped (judge again under a new judge name or
    rubric version). A private key (a pair a
    news item showed) keeps its reason in :data:`LOCAL_REASONS` next to the cache, not in it."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.local = path.with_name(LOCAL_REASONS)
        self.rows: dict[tuple[str, int, str], Verdict] = {}
        self.private: set[tuple[str, int, str]] = set()
        for r in _read_jsonl(path):
            k = (r["judge"], r["rubric"], r["pair"])
            self.rows[k] = _verdict(r)
            if r["reason"] is None:
                self.private.add(k)
        for r in _read_jsonl(self.local):
            k = (r["judge"], r["rubric"], r["pair"])
            if k in self.rows:
                self.rows[k]["reason"] = r["reason"]
                self.private.add(k)

    def get(self, judge: str, pair: str) -> Verdict | None:
        return self.rows.get((judge, RUBRIC_VERSION, pair))

    def put(self, judge: str, pair: str, v: Verdict, private: bool = False) -> bool:
        """Store ``v`` unless the key has a verdict already; ``True`` when stored."""
        k = (judge, RUBRIC_VERSION, pair)
        if private:
            self.private.add(k)
        if k in self.rows:
            return False
        self.rows[k] = v
        return True

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        public, local = [], []
        for (j, r, p), v in self.rows.items():
            head = {"judge": j, "rubric": r, "pair": p}
            if (j, r, p) in self.private:
                public.append({**head, **v, "reason": None})
                local.append({**head, "reason": v["reason"]})
            else:
                public.append({**head, **v})
        _write_jsonl(self.path, public)
        _write_jsonl(self.local, local)


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def _write_jsonl(path: Path, rows: Iterable[dict[str, Any]]) -> None:
    path.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8"
    )


def is_news(item_id: str) -> bool:
    """News text is not committed, so neither is a judge's reason about it."""
    return item_id.startswith("news:")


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
) -> dict[str, list[Path]]:
    """Write each judge's batches and return their paths by judge. A judge gets each
    distinct (Dutch, English) pair once, whatever run it came from, and only the pairs it has
    no verdict for under this rubric; an empty English is not sent (it scores
    :data:`NO_TRANSLATION`). Pairs are shuffled with ``seed`` and get opaque ids."""
    meta = {"kind": "judge", "rubric": RUBRIC_VERSION, "judges": list(judges)}
    return _write_blind_job(
        job_dir,
        meta,
        candidates,
        judges,
        lambda name, key: cache.get(name, key) is None,
        judge_prompt,
        {"rubric": RUBRIC_VERSION},
        size,
        seed,
    )


def write_rater_job(
    job_dir: Path,
    candidates: Sequence[Candidate],
    raters: Sequence[str],
    size: int = BATCH_SIZE,
    seed: int = SEED,
) -> dict[str, list[Path]]:
    """Batches for raters who make the sheet's call directly: acceptable or not, their own
    call, with an optional note, and no scores (:func:`rater_prompt`). Blind and shuffled like
    a judge job; every rater gets every pair, since rater calls are not judge verdicts and do
    not go into the judge cache."""
    meta = {"kind": "rater", "raters": list(raters), "judges": list(raters)}
    return _write_blind_job(
        job_dir, meta, candidates, raters, lambda name, key: True, rater_prompt, {}, size, seed
    )


def _write_blind_job(
    job_dir: Path,
    meta: dict[str, Any],
    candidates: Sequence[Candidate],
    names: Sequence[str],
    needs: Callable[[str, str], bool],
    prompt: Callable[[Path, Path], str],
    batch_head: dict[str, Any],
    size: int,
    seed: int,
) -> dict[str, list[Path]]:
    for name in names:
        if not _JUDGE_NAME.match(name):
            raise ValueError(f"judge name {name!r}: lower-case letters, digits and '-' only")
    _new_job(job_dir, {**meta, "seed": seed, "size": size})
    pairs: dict[str, tuple[str, str]] = {}
    for c in candidates:
        key = pair_key(c.nl, c.en)
        if c.en and key not in pairs and any(needs(n, key) for n in names):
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
    out: dict[str, list[Path]] = {}
    for name in names:
        folder = job_dir / name
        folder.mkdir()
        ids = [i for i, key in blind.items() if needs(name, key)]
        paths: list[Path] = []
        for b in range(0, len(ids), size):
            n = f"{b // size + 1:03d}"
            path = folder / f"batch-{n}.json"
            items = [
                {"id": i, "nl": pairs[blind[i]][0], "en": pairs[blind[i]][1]}
                for i in ids[b : b + size]
            ]
            _write_json(path, {"batch": path.stem, **batch_head, "items": items})
            (folder / f"prompt-{n}.txt").write_text(
                prompt(path, folder / f"answer-{n}.json"), encoding="utf-8"
            )
            paths.append(path)
        out[name] = paths
    return out


def judge_prompt(batch: Path, answer: Path) -> str:
    """What a judge subagent is told: the rubric, the batch to read, the answer to write."""
    return f"""\
You judge translations for a measurement. Judge every item of one batch file by the rubric \
below and write your judgments to one answer file.

Rubric (version {RUBRIC_VERSION}):
{RUBRIC}

Batch file: {batch.resolve()}
It is a JSON object whose "items" list holds, for each item, an "id", a Dutch sentence ("nl") \
and an English translation ("en"). Read only this file: do not open any other file, do not \
search, and do not run code.

Answer file: {answer.resolve()}
Write it with your file-writing tool. It holds one JSON object and nothing else:
{{"judgments": [{{"id": "<id>", "complete": n, "meaning": n, "natural": n, \
"acceptable": true or false, "reason": "<one short sentence>"}}]}}
Give exactly one judgment for every id in the batch and no other ids. Scores are whole \
numbers from 1 to 5. "acceptable" follows the rule in the rubric. The reason is one line.
When the file is written, reply with only: done
"""


RATER_QUESTION = (
    "Acceptable: nothing important is left out or added, the meaning is right, and the English "
    "is clear."
)
RATER_KEYS = frozenset({"id", "acceptable", "note"})


class RaterVerdict(TypedDict):
    acceptable: bool
    note: str | None


def rater_prompt(batch: Path, answer: Path) -> str:
    """What a rater subagent is told: the sheet's question, answered as its own call."""
    return f"""\
You rate translations as a careful human rater would, for a measurement. For every item of \
one batch file, decide whether the English translation is acceptable, and write your \
decisions to one answer file.

{RATER_QUESTION}
That answer is your own call: would a learner reading the Dutch be well served by this \
English? Decide each item on its own, from its Dutch and its English alone.

Batch file: {batch.resolve()}
It is a JSON object whose "items" list holds, for each item, an "id", a Dutch sentence ("nl") \
and an English translation ("en"). Read only this file: do not open any other file, do not \
search, and do not run code.

Answer file: {answer.resolve()}
Write it with your file-writing tool. It holds one JSON object and nothing else:
{{"ratings": [{{"id": "<id>", "acceptable": true or false, "note": "<a few words>" or null}}]}}
Give exactly one rating for every id in the batch and no other ids. The note is optional: \
one short line on what is wrong, or null.
When the file is written, reply with only: done
"""


def validate_rater_answer(data: Any, ids: Sequence[str]) -> dict[str, RaterVerdict]:
    """The calls of one rater answer file, by blind id. Raises :class:`AnswerError` unless it
    is ``{"ratings": [...]}`` with one entry per id of the batch, no other id, exactly the
    keys ``id``, ``acceptable`` (a boolean) and ``note`` (one line or null)."""
    problems: list[str] = []
    out: dict[str, RaterVerdict] = {}
    seen: list[str] = []
    for k, e in enumerate(_entries(data, "ratings", problems)):
        if not _check_keys(e, RATER_KEYS, f"entry {k}", problems):
            continue
        i = e["id"]
        if not isinstance(i, str):
            problems.append(f"entry {k}: id {i!r} is not text")
            continue
        seen.append(i)
        ok = True
        if type(e["acceptable"]) is not bool:
            problems.append(f"{i}: acceptable {e['acceptable']!r} is not true or false")
            ok = False
        note = e["note"]
        if note is not None and (not isinstance(note, str) or "\n" in note):
            problems.append(f"{i}: note must be one line or null")
            ok = False
        if ok:
            out[i] = {"acceptable": e["acceptable"], "note": note or None}
    _check_ids(seen, ids, problems)
    if problems:
        raise AnswerError(problems)
    return out


def merge_rater_job(job_dir: Path, root: Path) -> dict[str, dict[str, Any]]:
    """Read every rater's answers and write each target's ``rater-<rater>.jsonl`` (rows
    ``{id, rater, acceptable, note}``, merged by id). A news item's note is left out
    (``null``); the answer files, which are not committed, keep it. Returns, per rater, the
    batches ``merged``, ``invalid`` (with their problems) and ``missing``."""
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    key = json.loads((job_dir / "key.json").read_text(encoding="utf-8"))
    report: dict[str, dict[str, Any]] = {}
    for name in job["raters"]:
        merged, invalid, missing = [], {}, []
        calls: dict[str, RaterVerdict] = {}
        for n, batch, ids in _batches(job_dir / name):
            answer = job_dir / name / f"answer-{n}.json"
            if not answer.exists():
                missing.append(batch.stem)
                continue
            try:
                got = _read_answer(answer, ids, validate_rater_answer)
            except AnswerError as e:
                invalid[batch.stem] = e.problems
                continue
            calls.update((key["blind"][i], v) for i, v in got.items())
            merged.append(batch.stem)
        report[name] = {"merged": merged, "invalid": invalid, "missing": missing}
        targets: dict[str, list[dict[str, Any]]] = {}
        for c in key["candidates"]:
            v = calls.get(c["pair"]) if c["pair"] else None
            if v is not None:
                note = None if is_news(c["id"]) else v["note"]
                row = {"id": c["id"], "rater": name, "acceptable": v["acceptable"], "note": note}
                targets.setdefault(c["target"], []).append(row)
        for target, rows in targets.items():
            _merge_jsonl(root / target / f"rater-{name}.jsonl", rows)
    return report


def rater_label(
    key: Sequence[str], a: tuple[str, dict[str, bool]], b: tuple[str, dict[str, bool]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The label of a round from two rater passes: entry ``n`` (``key[n - 1]``) is acceptable
    only when both passes say so. Returns the ratings (``{n, acceptable, note}``, the note
    naming a split) and the entries the passes disagree on."""
    (na, la), (nb, lb) = a, b
    lacking = [i for i in key if i not in la or i not in lb]
    if lacking:
        raise ValueError(f"a pass has no call for {', '.join(lacking)}")
    ratings, split = [], []
    for n, i in enumerate(key, 1):
        note = None
        if la[i] != lb[i]:
            split.append({"n": n, "id": i, na: la[i], nb: lb[i]})
            yes = {True: "yes", False: "no"}
            note = f"passes disagree: {na} {yes[la[i]]}, {nb} {yes[lb[i]]}"
        ratings.append({"n": n, "acceptable": la[i] and lb[i], "note": note})
    return ratings, split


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
        if not isinstance(i, str):
            problems.append(f"entry {k}: id {i!r} is not text")
            continue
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
    _write_jsonl(path, kept.values())
    return kept


def merge_judge_job(
    job_dir: Path, root: Path, cache: JudgeCache, items: Sequence[Item]
) -> dict[str, dict[str, Any]]:
    """Read every judge's answers, put the valid ones in ``cache`` (saved), and write each
    target's ``judge-<judge>.jsonl`` (merged by id, with the judge and rubric version) and
    ``summary-<judge>.json``. Returns, per judge, the batches ``merged``, ``invalid`` (with
    their problems) and ``missing``; an invalid batch adds nothing. A news item's row has
    ``reason: null``; its reason is kept in the cache's local file only."""
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    key = json.loads((job_dir / "key.json").read_text(encoding="utf-8"))
    by_id = {it.id: it for it in items}
    private = {c["pair"] for c in key["candidates"] if c["pair"] and is_news(c["id"])}
    report: dict[str, dict[str, Any]] = {}
    for name in job["judges"]:
        merged, invalid, missing = [], {}, []
        for n, batch, ids in _batches(job_dir / name):
            answer = job_dir / name / f"answer-{n}.json"
            if not answer.exists():
                missing.append(batch.stem)
                continue
            try:
                verdicts = _read_answer(answer, ids, validate_answer)
            except AnswerError as e:
                invalid[batch.stem] = e.problems
                continue
            for i, v in verdicts.items():
                pair = key["blind"][i]
                cache.put(name, pair, v, private=pair in private)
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
                    row = {"id": c["id"], "judge": name, "rubric": RUBRIC_VERSION, **v}
                    if is_news(c["id"]):
                        row["reason"] = None
                    out.append(row)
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
    """Acceptable or not by item id, from a ``judge-<judge>.jsonl``, a ``rater-<rater>.jsonl``
    or an ``{id: bool}`` JSON file."""
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".jsonl":
        rows = [json.loads(x) for x in text.splitlines()]
        return {
            r["id"]: r["acceptable"] for r in rows if "rater" in r or r["rubric"] == RUBRIC_VERSION
        }
    return {str(k): bool(v) for k, v in json.loads(text).items()}


def pavlo_labels(sheet: dict[str, Any], key: Sequence[str]) -> dict[str, bool]:
    """Pavlo's blind sheet answers (``{round, ratings: [{n, acceptable, note}]}``) by item
    id; ``key[n - 1]`` is the id of entry ``n``."""
    for r in sheet["ratings"]:
        if not 1 <= r["n"] <= len(key):
            raise ValueError(f"entry {r['n']} is not in the key (1 to {len(key)})")
    return {key[r["n"] - 1]: bool(r["acceptable"]) for r in sheet["ratings"]}


# The stand-in AI English, made by a translating subagent with the app's prompt (not used yet).


def write_translate_job(
    job_dir: Path, items: Sequence[Item], size: int = TRANSLATE_BATCH
) -> list[Path]:
    """Batches as the app sends them: ``batch-NNN.txt`` is the user message (``N. sentence``
    lines, a document's sentences together in reading order), ``prompt-NNN.txt`` gives the
    subagent the app's system text, ``key.json`` the ids of each batch in line order."""
    _new_job(
        job_dir,
        {
            "kind": "translate",
            "size": size,
            "prompt": "packages/ai/src/tasks.ts translateSentences",
        },
    )
    ordered = sorted(
        items, key=lambda it: (it.doc is None, it.doc or "", it.para or 0, it.idx or 0, it.id)
    )
    key: dict[str, list[str]] = {}
    paths: list[Path] = []
    for b in range(0, len(ordered), size):
        n = f"{b // size + 1:03d}"
        path = job_dir / f"batch-{n}.txt"
        batch = ordered[b : b + size]
        path.write_text("\n".join(f"{k + 1}. {it.nl}" for k, it in enumerate(batch)), "utf-8")
        (job_dir / f"prompt-{n}.txt").write_text(
            translate_prompt(path, job_dir / f"answer-{n}.txt"), encoding="utf-8"
        )
        key[path.stem] = [it.id for it in batch]
        paths.append(path)
    _write_json(job_dir / "key.json", key)
    return paths


def translate_prompt(batch: Path, answer: Path) -> str:
    return f"""\
You answer one translation request the way the model behind the app does. Its system \
instructions, word for word:

{APP_TRANSLATE_SYSTEM}

The user message is the whole content of this file: {batch.resolve()}
Read only this file.

Write your reply to this file with your file-writing tool, the numbered list and nothing \
else: {answer.resolve()}
When the file is written, reply with only: done
"""


def validate_translations(text: str, ids: Sequence[str]) -> dict[str, str]:
    """The English of one answer by id, read the way the app reads a reply (``N. text`` or
    ``N) text`` lines, anything else ignored). :class:`AnswerError` when a number is missing
    or empty, repeated, or not in the batch."""
    problems: list[str] = []
    lines: dict[int, str] = {}
    for line in text.split("\n"):
        m = _NUMBERED.match(line)
        if not m:
            continue
        n = int(m.group(1))
        if not 1 <= n <= len(ids):
            problems.append(f"line {n}: not in the batch (1 to {len(ids)})")
        elif n in lines:
            problems.append(f"line {n}: answered twice")
        elif not m.group(2).strip():
            problems.append(f"line {n}: empty")
        else:
            lines[n] = m.group(2)
    problems += [f"line {n}: missing" for n in range(1, len(ids) + 1) if n not in lines]
    if problems:
        raise AnswerError(problems)
    return {ids[n - 1]: en for n, en in lines.items()}


def merge_translate_job(job_dir: Path, out_path: Path, model: str) -> dict[str, Any]:
    """Merge the valid answers into ``out_path`` (rows ``{id, en, model, via}``, by id)."""
    key = json.loads((job_dir / "key.json").read_text(encoding="utf-8"))
    merged, invalid, missing = [], {}, []
    rows: list[dict[str, Any]] = []
    for stem, ids in key.items():
        answer = job_dir / f"answer-{stem.removeprefix('batch-')}.txt"
        if not answer.exists():
            missing.append(stem)
            continue
        try:
            english = validate_translations(answer.read_text(encoding="utf-8"), ids)
        except AnswerError as e:
            invalid[stem] = e.problems
            continue
        rows += [{"id": i, "en": english[i], "model": model, "via": VIA} for i in ids]
        merged.append(stem)
    if rows:
        _merge_jsonl(out_path, rows)
    return {"merged": merged, "invalid": invalid, "missing": missing}
