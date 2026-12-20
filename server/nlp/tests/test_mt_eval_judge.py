"""The judging protocol: a fixed rubric, blind batches for judge subagents, strict answer
files merged per item, summaries and agreement. Judge answers here are fakes."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mt_bench  # noqa: E402
from mt_eval import judge  # noqa: E402
from mt_eval.judge import (  # noqa: E402
    RUBRIC,
    RUBRIC_VERSION,
    AnswerError,
    JudgeCache,
    acceptable,
    agreement,
    merge_judge_job,
    merge_translate_job,
    pavlo_labels,
    ref_candidates,
    run_candidates,
    summarize,
    validate_answer,
    validate_translations,
    write_judge_job,
    write_translate_job,
)
from mt_eval.testset import Item, bucket_of  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
RUBRIC_V1_SHA256 = "53cbd8ae41124d0b42789ed8dafd49143fcc868835e9c443329b5a0717e441bd"


def _item(id: str, nl: str, source: str = "tatoeba", **kw: object) -> Item:
    base: dict[str, object] = {
        "id": id,
        "nl": nl,
        "source": source,
        "level": None,
        "words": len(nl.split()),
        "bucket": bucket_of(len(nl.split())),
        "split": "build",
        "doc": None,
        "para": None,
        "idx": None,
        "ref_en": None,
        "ref_kind": "none",
        "licence": "CC BY 2.0 FR",
    }
    base.update(kw)
    return Item(**base)  # type: ignore[arg-type]


def _row(id: str, en: str, rejected: bool = False) -> dict[str, Any]:
    return {"id": id, "en": en, "mt": en, "rejected": rejected, "cut_ok": None, "ms": 1.0}


def _good(id: str, complete: int = 5, meaning: int = 5, natural: int = 5) -> dict[str, Any]:
    v = {"complete": complete, "meaning": meaning, "natural": natural, "reason": "Fine."}
    return {"id": id, **v, "acceptable": acceptable(v)}  # type: ignore[arg-type]


def _answer_all(job: Path, judge_name: str, **scores: int) -> None:
    """A fake judge: every item of every batch gets ``scores`` (default 5/5/5)."""
    for batch in sorted((job / judge_name).glob("batch-*.json")):
        n = batch.stem.split("-")[1]
        ids = [it["id"] for it in json.loads(batch.read_text())["items"]]
        answer = {"judgments": [_good(i, **scores) for i in ids]}
        (job / judge_name / f"answer-{n}.json").write_text(json.dumps(answer))


ITEMS = [_item(f"tatoeba:{k}", f"Dit is zin nummer {k}.") for k in range(30)]


def test_rubric_file_holds_the_rubric_and_its_version() -> None:
    text = (ROOT / "measurements" / "translations" / "rubric.md").read_text()
    assert RUBRIC in text
    assert f"Version {RUBRIC_VERSION}" in text


def test_acceptable_edges() -> None:
    def v(c: int, m: int, n: int) -> Any:
        return {"complete": c, "meaning": m, "natural": n}

    assert acceptable(v(4, 4, 3))
    assert not acceptable(v(3, 5, 5))
    assert not acceptable(v(5, 3, 5))
    assert not acceptable(v(5, 5, 2))


def test_batches_are_blind_shuffled_and_sized(tmp_path: Path) -> None:
    rows_a = [_row(it.id, f"This is sentence {k}.") for k, it in enumerate(ITEMS)]
    rows_b = [_row(it.id, f"Sentence {k} it is.") for k, it in enumerate(ITEMS)]
    cands = run_candidates("runs/baseline", ITEMS, rows_a) + run_candidates(
        "runs/combo", ITEMS, rows_b
    )
    job = tmp_path / "judging" / "j1"
    batches = write_judge_job(job, cands, ["sonnet"], JudgeCache(tmp_path / "c.jsonl"), seed=1)[
        "sonnet"
    ]
    assert len(batches) == 3  # 60 pairs, 25 a batch
    seen: list[dict[str, str]] = []
    for b in batches:
        data = json.loads(b.read_text())
        assert data["rubric"] == RUBRIC_VERSION
        assert len(data["items"]) <= judge.BATCH_SIZE
        for it in data["items"]:
            assert set(it) == {"id", "nl", "en"}
            assert "tatoeba" not in it["id"] and "baseline" not in it["id"]
            assert "combo" not in it["id"]
        seen += data["items"]
        assert "baseline" not in b.read_text() and "combo" not in b.read_text()
    assert len(seen) == 60
    order = [it["en"] for it in seen]
    assert order != sorted(order) and order[:2] != ["This is sentence 0.", "This is sentence 1."]
    # a fixed seed gives the same batches; another seed another order
    again = write_judge_job(
        tmp_path / "j2", cands, ["sonnet"], JudgeCache(tmp_path / "d.jsonl"), seed=1
    )["sonnet"]
    assert [p.read_text() for p in again] == [p.read_text() for p in batches]
    other = write_judge_job(
        tmp_path / "j3", cands, ["sonnet"], JudgeCache(tmp_path / "e.jsonl"), seed=2
    )["sonnet"]
    assert [p.read_text() for p in other] != [p.read_text() for p in batches]


def test_the_same_pair_from_two_settings_is_judged_once(tmp_path: Path) -> None:
    items = ITEMS[:2]
    rows = [_row(it.id, "Same English.") for it in items]
    cands = run_candidates("runs/a", items, rows) + run_candidates("runs/b", items, rows[:1])
    job = tmp_path / "job"
    write_judge_job(job, cands, ["sonnet"], JudgeCache(tmp_path / "c.jsonl"))
    items_sent = json.loads((job / "sonnet" / "batch-001.json").read_text())["items"]
    assert len(items_sent) == 2  # three candidates, two distinct (nl, en) pairs


def test_prompt_names_the_rubric_batch_and_answer_paths(tmp_path: Path) -> None:
    rows = [_row(it.id, "English.") for it in ITEMS[:3]]
    job = tmp_path / "job"
    write_judge_job(
        job,
        run_candidates("runs/x", ITEMS[:3], rows),
        ["sonnet", "haiku"],
        JudgeCache(tmp_path / "c.jsonl"),
    )
    for name in ("sonnet", "haiku"):
        prompt = (job / name / "prompt-001.txt").read_text()
        assert RUBRIC in prompt
        assert str((job / name / "batch-001.json").resolve()) in prompt
        assert str((job / name / "answer-001.json").resolve()) in prompt
        assert "key.json" not in prompt
        # the key and the other judge's answers are outside the folder a judge reads
        assert not (job / name / "key.json").exists() and (job / "key.json").exists()


def test_empty_english_is_not_sent_and_scores_one(tmp_path: Path) -> None:
    items = [_item("t:1", "Een zin."), _item("t:2", "Nog een zin.")]
    rows = [_row("t:1", "", rejected=True), _row("t:2", "Another sentence.")]
    job = tmp_path / "judging" / "j"
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    write_judge_job(job, run_candidates("runs/baseline", items, rows), ["sonnet"], cache)
    sent = json.loads((job / "sonnet" / "batch-001.json").read_text())["items"]
    assert [it["nl"] for it in sent] == ["Nog een zin."]
    _answer_all(job, "sonnet")
    merge_judge_job(job, tmp_path, cache, items)
    out = [
        json.loads(x)
        for x in (tmp_path / "runs/baseline/judge-sonnet.jsonl").read_text().splitlines()
    ]
    by_id = {r["id"]: r for r in out}
    assert by_id["t:1"]["complete"] == 1 and by_id["t:1"]["meaning"] == 1
    assert by_id["t:1"]["natural"] == 1 and by_id["t:1"]["acceptable"] is False
    assert by_id["t:1"]["reason"] == "No translation."


def test_merge_records_judge_and_rubric_per_item(tmp_path: Path) -> None:
    items = ITEMS[:3]
    rows = [_row(it.id, "Same English.") for it in items[:2]] + [_row(items[2].id, "Other.")]
    cands = run_candidates("runs/a", items, rows) + run_candidates("runs/b", items, rows)
    job = tmp_path / "judging" / "j"
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    write_judge_job(job, cands, ["sonnet"], cache)
    _answer_all(job, "sonnet", complete=4, meaning=4, natural=3)
    report = merge_judge_job(job, tmp_path, cache, items)
    assert report["sonnet"]["missing"] == [] and report["sonnet"]["invalid"] == {}
    for target in ("runs/a", "runs/b"):
        out = [
            json.loads(x)
            for x in (tmp_path / target / "judge-sonnet.jsonl").read_text().splitlines()
        ]
        assert [r["id"] for r in out] == [it.id for it in items]
        for r in out:
            assert r["judge"] == "sonnet" and r["rubric"] == RUBRIC_VERSION
            assert (r["complete"], r["meaning"], r["natural"], r["acceptable"]) == (4, 4, 3, True)
        summary = json.loads((tmp_path / target / "summary-sonnet.json").read_text())
        assert summary["all"]["n"] == 3 and summary["all"]["acceptable"] == 1.0
    # the cache holds no Dutch or English, only the pair's hash and the verdict
    text = (tmp_path / "judge-cache.jsonl").read_text()
    assert "Same English" not in text and "zin" not in text


def test_judged_pairs_are_not_sent_again(tmp_path: Path) -> None:
    items = ITEMS[:5]
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job = tmp_path / "judging" / "j1"
    write_judge_job(job, run_candidates("runs/a", items, rows), ["sonnet"], cache)
    _answer_all(job, "sonnet")
    merge_judge_job(job, tmp_path, cache, items)
    reread = JudgeCache(tmp_path / "judge-cache.jsonl")
    assert write_judge_job(
        tmp_path / "judging" / "j2", run_candidates("runs/a", items, rows), ["sonnet"], reread
    ) == {"sonnet": []}
    # another judge has not seen them yet
    assert (
        len(
            write_judge_job(
                tmp_path / "judging" / "j3",
                run_candidates("runs/a", items, rows),
                ["haiku"],
                reread,
            )["haiku"]
        )
        == 1
    )


def test_missing_and_invalid_answers_are_reported(tmp_path: Path) -> None:
    items = ITEMS
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job = tmp_path / "judging" / "j"
    write_judge_job(job, run_candidates("runs/a", items, rows), ["sonnet"], cache)
    batch = job / "sonnet" / "batch-001.json"
    ids = [it["id"] for it in json.loads(batch.read_text())["items"]]
    bad = {"judgments": [_good(i) for i in ids[1:]]}
    (job / "sonnet" / "answer-001.json").write_text(json.dumps(bad))
    report = merge_judge_job(job, tmp_path, cache, items)
    assert report["sonnet"]["missing"] == ["batch-002"]
    assert list(report["sonnet"]["invalid"]) == ["batch-001"]
    assert len(cache.rows) == 0
    summary = json.loads((tmp_path / "runs/a/summary-sonnet.json").read_text())
    assert summary["all"]["missing"] == 30


GOOD_IDS = ["x001", "x002"]


def _answer(*judgments: dict[str, Any]) -> dict[str, Any]:
    return {"judgments": list(judgments)}


@pytest.mark.parametrize(
    ("data", "problem"),
    [
        (_answer(_good("x001")), "missing"),
        (_answer(_good("x001"), _good("x002"), _good("x003")), "unknown"),
        (_answer(_good("x001"), _good("x002"), {**_good("x002"), "id": ["x"]}), "id"),
        (_answer(_good("x001"), _good("x001"), _good("x002")), "twice"),
        (_answer(_good("x001"), {**_good("x002"), "complete": 6}), "complete"),
        (_answer(_good("x001"), {**_good("x002"), "meaning": 0}), "meaning"),
        (_answer(_good("x001"), {**_good("x002"), "natural": "5"}), "natural"),
        (_answer(_good("x001"), {**_good("x002"), "natural": True}), "natural"),
        (_answer(_good("x001"), {**_good("x002"), "natural": 4.0}), "natural"),
        (_answer(_good("x001"), {**_good("x002"), "setting": "a"}), "keys"),
        (_answer(_good("x001"), {k: v for k, v in _good("x002").items() if k != "reason"}), "keys"),
        (_answer(_good("x001"), {**_good("x002"), "acceptable": "yes"}), "acceptable"),
        (_answer(_good("x001"), {**_good("x002", complete=3), "acceptable": True}), "acceptable"),
        (_answer(_good("x001"), {**_good("x002"), "reason": ""}), "reason"),
        (_answer(_good("x001"), {**_good("x002"), "reason": "One.\nTwo."}), "reason"),
        ({"judgments": [_good("x001"), _good("x002")], "notes": "x"}, "top level"),
        ([_good("x001"), _good("x002")], "top level"),
    ],
)
def test_the_validator_rejects_a_bad_answer(data: Any, problem: str) -> None:
    with pytest.raises(AnswerError) as err:
        validate_answer(data, GOOD_IDS)
    assert problem in str(err.value)


def test_the_validator_takes_a_good_answer() -> None:
    got = validate_answer(_answer(_good("x002", 4, 4, 3), _good("x001", 2, 5, 5)), GOOD_IDS)
    assert got["x002"] == {
        "complete": 4,
        "meaning": 4,
        "natural": 3,
        "acceptable": True,
        "reason": "Fine.",
    }
    assert got["x001"]["acceptable"] is False


def test_an_answer_that_is_not_json_is_invalid(tmp_path: Path) -> None:
    items = ITEMS[:2]
    rows = [_row(it.id, "English.") for it in items]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job = tmp_path / "judging" / "j"
    write_judge_job(job, run_candidates("runs/a", items, rows), ["sonnet"], cache)
    (job / "sonnet" / "answer-001.json").write_text("Here you go: {")
    report = merge_judge_job(job, tmp_path, cache, items)
    assert "JSON" in report["sonnet"]["invalid"]["batch-001"][0]


def test_refs_judge_only_human_references(tmp_path: Path) -> None:
    items = [
        _item("tatoeba:1", "Hallo.", ref_en="Hello.", ref_kind="human"),
        _item("story:a:0", "Hoi.", source="story", ref_en="Hi.", ref_kind="story"),
        _item("vuurtoren:1:0", "Licht.", source="vuurtoren"),
    ]
    cands = ref_candidates(items)
    assert [(c.target, c.id, c.en) for c in cands] == [("refs", "tatoeba:1", "Hello.")]


def test_vuurtoren_reported_alone() -> None:
    items = [
        _item("vuurtoren:1:0", "Een.", source="vuurtoren", split="test"),
        _item("pavlo:1:0", "Twee.", source="pavlo"),
        _item("story:s:0", "Drie.", source="story", level="A1"),
        _item("tatoeba:9", "Vier vijf zes zeven acht negen tien elf twaalf dertien veertien."),
    ]
    rows = [_row(it.id, "x") for it in items]
    rows[2]["rejected"] = True
    v = {"complete": 5, "meaning": 5, "natural": 5, "acceptable": True, "reason": "Fine."}
    bad = {"complete": 2, "meaning": 3, "natural": 5, "acceptable": False, "reason": "Cut."}
    verdicts = {"vuurtoren:1:0": v, "pavlo:1:0": bad, "story:s:0": v}
    s = summarize(items, rows, verdicts)
    assert s["vuurtoren"]["n"] == 2
    assert s["vuurtoren"]["acceptable"] == 0.5
    assert s["vuurtoren"]["complete_le_2"] == 1
    assert s["vuurtoren"]["mean_min"] == 3.5
    assert s["all"]["n"] == 4 and s["all"]["missing"] == 1 and s["all"]["rejected"] == 1
    assert s["by_source"]["story"]["n"] == 1
    assert s["by_bucket"]["medium"]["n"] == 1
    assert s["by_level"]["A1"]["n"] == 1
    assert s["by_split"]["test"]["n"] == 1


def test_agreement_counts_and_kappa() -> None:
    a = {"1": True, "2": True, "3": False, "4": False, "5": True}
    b = {"1": True, "2": False, "3": False, "4": False, "6": True}
    got = agreement(a, b)
    assert got["n"] == 4 and got["agree"] == 3 and got["rate"] == 0.75
    assert got["confusion"] == {"both_yes": 1, "both_no": 2, "a_yes_b_no": 1, "a_no_b_yes": 0}
    assert got["kappa"] == pytest.approx(0.5)
    assert got["passed"] is False
    assert agreement(a, a)["passed"] is True


def test_pavlo_labels_map_sheet_numbers_to_ids() -> None:
    sheet = {
        "round": 1,
        "ratings": [
            {"n": 2, "acceptable": False, "note": ""},
            {"n": 1, "acceptable": True, "note": "ok"},
        ],
    }
    assert pavlo_labels(sheet, ["a:1", "b:2"]) == {"a:1": True, "b:2": False}


def test_the_stand_in_prompt_is_the_apps_translate_sentences_prompt() -> None:
    src = (ROOT / "packages" / "ai" / "src" / "tasks.ts").read_text()
    body = src[src.index("export async function translateSentences") :]
    system = body[body.index("system:") : body.index("messages:")]
    assert "".join(re.findall(r'"((?:[^"\\]|\\.)*)"', system)) == judge.APP_TRANSLATE_SYSTEM
    batch = re.search(r"const TRANSLATE_BATCH = (\d+);", src)
    assert batch is not None and int(batch.group(1)) == judge.TRANSLATE_BATCH == 40


def test_translate_batches_are_the_apps_numbered_lines(tmp_path: Path) -> None:
    items = [
        _item("story:s:1", "Twee.", source="story", doc="story:s", para=0, idx=1),
        _item("story:s:0", "Een.", source="story", doc="story:s", para=0, idx=0),
        _item("tatoeba:3", "Drie."),
    ]
    job = tmp_path / "ai-jobs" / "t"
    batches = write_translate_job(job, items, size=2)
    assert batches[0].read_text() == "1. Een.\n2. Twee."
    prompt = (job / "prompt-001.txt").read_text()
    assert judge.APP_TRANSLATE_SYSTEM in prompt
    assert str(batches[0].resolve()) in prompt
    assert str((job / "answer-001.txt").resolve()) in prompt


@pytest.mark.parametrize(
    "text",
    ["1. One.", "1. One.\n2.   ", "1. One.\n2. Two.\n3. Three.", "1. One.\n1. Uno.\n2. Two."],
)
def test_the_translate_reader_is_strict(text: str) -> None:
    with pytest.raises(AnswerError):
        validate_translations(text, ["a", "b"])


def test_the_translate_reader_parses_like_the_app() -> None:
    got = validate_translations("Here:\n 2) Two. \n1. One.", ["a", "b"])
    assert got == {"a": "One.", "b": "Two."}


def test_translate_answers_merge_with_their_model(tmp_path: Path) -> None:
    items = [_item("t:1", "Een."), _item("t:2", "Twee."), _item("t:3", "Drie.")]
    job = tmp_path / "ai-jobs" / "t"
    write_translate_job(job, items, size=2)
    (job / "answer-001.txt").write_text("1. One.\n2. Two.")
    out = tmp_path / "ai" / "sonnet" / "english.jsonl"
    report = merge_translate_job(job, out, model="sonnet")
    assert report["missing"] == ["batch-002"]
    rows = [json.loads(x) for x in out.read_text().splitlines()]
    assert {r["id"]: r["en"] for r in rows} == {"t:1": "One.", "t:2": "Two."}
    assert all(r["model"] == "sonnet" and r["via"] == "claude-code-subagent" for r in rows)


def test_rubric_version_1_is_pinned() -> None:
    # editing RUBRIC means a new RUBRIC_VERSION
    assert RUBRIC_VERSION == 1
    assert hashlib.sha256(RUBRIC.encode()).hexdigest() == RUBRIC_V1_SHA256


def _verdicts_of(path: Path) -> dict[str, dict[str, Any]]:
    return {r["id"]: r for r in map(json.loads, path.read_text().splitlines())}


def test_each_judge_gets_only_the_pairs_it_lacks(tmp_path: Path) -> None:
    items = ITEMS[:2]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job1 = tmp_path / "judging" / "j1"
    write_judge_job(
        job1, run_candidates("runs/a", items[:1], [_row(items[0].id, "P.")]), ["sonnet"], cache
    )
    _answer_all(job1, "sonnet")
    merge_judge_job(job1, tmp_path, cache, items)
    rows_b = [_row(items[0].id, "P."), _row(items[1].id, "Q.")]
    job2 = tmp_path / "judging" / "j2"
    batches = write_judge_job(
        job2, run_candidates("runs/b", items, rows_b), ["sonnet", "haiku"], cache
    )
    sent = {
        name: [it["en"] for b in paths for it in json.loads(b.read_text())["items"]]
        for name, paths in batches.items()
    }
    assert sent["sonnet"] == ["Q."]
    assert sorted(sent["haiku"]) == ["P.", "Q."]


def test_a_cached_verdict_is_never_overwritten(tmp_path: Path) -> None:
    items = ITEMS[:1]
    rows = [_row(items[0].id, "P.")]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    # two jobs written before either is merged both send the pair to sonnet
    job1, job2 = tmp_path / "judging" / "j1", tmp_path / "judging" / "j2"
    write_judge_job(job1, run_candidates("runs/a", items, rows), ["sonnet"], cache)
    write_judge_job(job2, run_candidates("runs/b", items, rows), ["sonnet"], cache)
    _answer_all(job1, "sonnet")
    merge_judge_job(job1, tmp_path, cache, items)
    _answer_all(job2, "sonnet", complete=3)
    merge_judge_job(job2, tmp_path, cache, items)
    reread = JudgeCache(tmp_path / "judge-cache.jsonl")
    v = reread.get("sonnet", judge.pair_key(items[0].nl, "P."))
    assert v is not None and v["complete"] == 5
    for target in ("runs/a", "runs/b"):
        assert _verdicts_of(tmp_path / target / "judge-sonnet.jsonl")[items[0].id]["complete"] == 5


def _committed(root: Path, base: Path) -> list[Path]:
    """Files under ``root`` that git would not ignore if ``root`` were ``base``."""
    files = [p for p in root.rglob("*") if p.is_file()]
    rels = [str(base / p.relative_to(root)) for p in files]
    out = subprocess.run(
        ["git", "check-ignore", "--no-index", "--stdin"],
        cwd=ROOT,
        input="\n".join(rels),
        capture_output=True,
        text=True,
    )
    ignored = set(out.stdout.split())
    return [p for p, r in zip(files, rels, strict=True) if r not in ignored]


def test_no_committed_file_holds_a_news_reason(tmp_path: Path) -> None:
    items = [_item("news:2026-12-20/x:0", "Het kabinet is gevallen.", source="news"), ITEMS[0]]
    rows = [_row(items[0].id, "The cabinet fell."), _row(items[1].id, "This is it.")]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job = tmp_path / "judging" / "j"
    write_judge_job(job, run_candidates("runs/baseline", items, rows), ["sonnet"], cache)
    batch = job / "sonnet" / "batch-001.json"
    answer = {"judgments": []}
    for it in json.loads(batch.read_text())["items"]:
        reason = "SECRET the cabinet fell." if it["en"] == "The cabinet fell." else "PUBLIC fine."
        answer["judgments"].append({**_good(it["id"]), "reason": reason})
    (job / "sonnet" / "answer-001.json").write_text(json.dumps(answer))
    merge_judge_job(job, tmp_path, cache, items)
    committed = _committed(tmp_path, Path("measurements/translations"))
    assert {p.name for p in committed} >= {
        "judge-cache.jsonl",
        "judge-sonnet.jsonl",
        "summary-sonnet.json",
    }
    for p in committed:
        assert "SECRET" not in p.read_text(), p
    assert "PUBLIC" in (tmp_path / "runs/baseline/judge-sonnet.jsonl").read_text()
    assert (
        _verdicts_of(tmp_path / "runs/baseline/judge-sonnet.jsonl")[items[0].id]["reason"] is None
    )
    # the reason is kept in a local file, and the cache gives it back
    assert "SECRET" in (tmp_path / judge.LOCAL_REASONS).read_text()
    v = JudgeCache(tmp_path / "judge-cache.jsonl").get(
        "sonnet", judge.pair_key(items[0].nl, "The cabinet fell.")
    )
    assert v is not None and v["reason"] == "SECRET the cabinet fell."


def test_pavlo_labels_refuse_numbers_outside_the_key() -> None:
    for n in (0, 3):
        with pytest.raises(ValueError):
            pavlo_labels(
                {"round": 1, "ratings": [{"n": n, "acceptable": True, "note": ""}]}, ["a", "b"]
            )


def test_cli_ids_limit_a_job_to_the_given_items(tmp_path: Path) -> None:
    items = ITEMS[:4]
    (tmp_path / "testset.jsonl").write_text(
        "\n".join(json.dumps(it.__dict__) for it in items) + "\n"
    )
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    (run_dir / "translations.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    key = tmp_path / "key.json"
    key.write_text(json.dumps([items[2].id, items[0].id]))
    mt_bench.main(
        [
            "judge-batch",
            "--dir",
            str(tmp_path),
            "--job",
            "f",
            "--run",
            "baseline",
            "--split",
            "all",
            "--judges",
            "fable",
            "--ids",
            str(key),
        ]
    )
    cands = json.loads((tmp_path / "judging" / "f" / "key.json").read_text())["candidates"]
    assert sorted(c["id"] for c in cands) == sorted([items[0].id, items[2].id])


def test_cli_batches_and_merges_a_run(tmp_path: Path) -> None:
    items = ITEMS[:4]
    (tmp_path / "testset.jsonl").write_text(
        "\n".join(json.dumps(it.__dict__) for it in items) + "\n"
    )
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    (run_dir / "translations.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    mt_bench.main(
        [
            "judge-batch",
            "--dir",
            str(tmp_path),
            "--job",
            "j1",
            "--run",
            "baseline",
            "--split",
            "all",
            "--judges",
            "sonnet",
        ]
    )
    job = tmp_path / "judging" / "j1"
    assert (job / "sonnet" / "prompt-001.txt").exists()
    _answer_all(job, "sonnet")
    mt_bench.main(["judge-merge", "--dir", str(tmp_path), "--job", "j1"])
    out = (run_dir / "judge-sonnet.jsonl").read_text().splitlines()
    assert len(out) == 4
    mt_bench.main(
        ["judge-agree", str(run_dir / "judge-sonnet.jsonl"), str(run_dir / "judge-sonnet.jsonl")]
    )


# The rater mode: a direct acceptable call per item, as a careful human rater would make it.


def _rate_all(job: Path, rater: str, ok: Any = True, note: str | None = None) -> None:
    """A fake rater: every item gets ``ok`` (or ``ok(id)``) and ``note``."""
    for batch in sorted((job / rater).glob("batch-*.json")):
        n = batch.stem.split("-")[1]
        ids = [it["id"] for it in json.loads(batch.read_text())["items"]]
        ratings = [
            {"id": i, "acceptable": ok(i) if callable(ok) else ok, "note": note} for i in ids
        ]
        (job / rater / f"answer-{n}.json").write_text(json.dumps({"ratings": ratings}))


def test_the_rater_prompt_asks_for_the_raters_own_call_and_no_scores(tmp_path: Path) -> None:
    rows = [_row(it.id, "English.") for it in ITEMS[:3]]
    job = tmp_path / "job"
    judge.write_rater_job(job, run_candidates("runs/x", ITEMS[:3], rows), ["fable-rater-1"])
    prompt = (job / "fable-rater-1" / "prompt-001.txt").read_text()
    assert judge.RATER_QUESTION in prompt
    assert "your own call" in prompt
    assert str((job / "fable-rater-1" / "batch-001.json").resolve()) in prompt
    assert str((job / "fable-rater-1" / "answer-001.json").resolve()) in prompt
    # no rubric scores and no score rule
    assert RUBRIC not in prompt
    for word in ('"complete"', '"meaning"', '"natural"', "score", "rubric", "1 to 5"):
        assert word not in prompt.lower()
    assert "any other file" in prompt
    data = json.loads((job / "fable-rater-1" / "batch-001.json").read_text())
    assert "rubric" not in data
    assert json.loads((job / "job.json").read_text())["kind"] == "rater"


def test_the_rater_job_ignores_the_judge_cache_and_is_blind(tmp_path: Path) -> None:
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(ITEMS)]
    job = tmp_path / "judging" / "r"
    batches = judge.write_rater_job(
        job, run_candidates("runs/baseline", ITEMS, rows), ["a", "b"], seed=7
    )
    assert [len(batches[n]) for n in ("a", "b")] == [2, 2]
    for b in batches["a"]:
        assert "tatoeba" not in b.read_text() and "baseline" not in b.read_text()
    other = judge.write_rater_job(
        tmp_path / "judging" / "r2", run_candidates("runs/baseline", ITEMS, rows), ["a"], seed=8
    )
    assert [p.read_text() for p in other["a"]] != [p.read_text() for p in batches["a"]]


@pytest.mark.parametrize(
    ("data", "problem"),
    [
        ({"judgments": []}, "top level"),
        ({"ratings": [{"id": "x001", "acceptable": True}]}, "keys"),
        ({"ratings": [{"id": "x001", "acceptable": "yes", "note": None}]}, "true or false"),
        ({"ratings": [{"id": "x001", "acceptable": True, "note": "a\nb"}]}, "one line"),
        ({"ratings": [{"id": "x001", "acceptable": True, "note": 3}]}, "one line"),
        (
            {
                "ratings": [
                    {"id": "x001", "acceptable": True, "note": None, "complete": 5},
                ]
            },
            "keys",
        ),
        ({"ratings": [{"id": "x009", "acceptable": True, "note": None}]}, "unknown id"),
    ],
)
def test_the_rater_validator_rejects_a_bad_answer(data: Any, problem: str) -> None:
    with pytest.raises(AnswerError, match=problem):
        judge.validate_rater_answer(data, ["x001"])


def test_the_rater_validator_takes_a_good_answer() -> None:
    data = {
        "ratings": [
            {"id": "x001", "acceptable": False, "note": "Drops the second clause."},
            {"id": "x002", "acceptable": True, "note": None},
        ]
    }
    out = judge.validate_rater_answer(data, GOOD_IDS)
    assert out == {
        "x001": {"acceptable": False, "note": "Drops the second clause."},
        "x002": {"acceptable": True, "note": None},
    }


def test_rater_merge_writes_labels_and_keeps_news_notes_out(tmp_path: Path) -> None:
    items = [*ITEMS[:3], _item("news:2026-12-20/a:0", "Een nieuwszin.", source="news")]
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    job = tmp_path / "judging" / "r"
    judge.write_rater_job(job, run_candidates("runs/baseline", items, rows), ["rater-1"])
    _rate_all(job, "rater-1", ok=True, note="Reads well.")

    report = judge.merge_rater_job(job, tmp_path)

    assert report["rater-1"] == {"merged": ["batch-001"], "invalid": {}, "missing": []}
    out = [
        json.loads(x)
        for x in (tmp_path / "runs/baseline/rater-rater-1.jsonl").read_text().splitlines()
    ]
    by_id = {r["id"]: r for r in out}
    assert set(by_id) == {it.id for it in items}
    assert all(r["rater"] == "rater-1" and r["acceptable"] is True for r in out)
    assert by_id["news:2026-12-20/a:0"]["note"] is None
    assert by_id[ITEMS[0].id]["note"] == "Reads well."
    # rater calls are not judge verdicts
    assert not (tmp_path / "judge-cache.jsonl").exists()
    assert judge.labels_of(tmp_path / "runs/baseline/rater-rater-1.jsonl") == {
        it.id: True for it in items
    }


def test_rater_label_is_acceptable_only_when_both_say_yes() -> None:
    key = ["a", "b", "c", "d"]
    one = {"a": True, "b": True, "c": False, "d": False}
    two = {"a": True, "b": False, "c": True, "d": False}

    ratings, split = judge.rater_label(key, ("p1", one), ("p2", two))

    assert [r["acceptable"] for r in ratings] == [True, False, False, False]
    assert [r["n"] for r in ratings] == [1, 2, 3, 4]
    assert split == [
        {"n": 2, "id": "b", "p1": True, "p2": False},
        {"n": 3, "id": "c", "p1": False, "p2": True},
    ]
    assert ratings[1]["note"] == "passes disagree: p1 yes, p2 no"
    assert ratings[0]["note"] is None


def test_rater_label_needs_both_passes_on_every_entry() -> None:
    with pytest.raises(ValueError, match="b"):
        judge.rater_label(["a", "b"], ("p1", {"a": True, "b": True}), ("p2", {"a": True}))
