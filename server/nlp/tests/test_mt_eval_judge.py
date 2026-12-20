"""The judging protocol: a fixed rubric, blind batches for judge subagents, strict answer
files merged per item, summaries and agreement. Judge answers here are fakes."""

from __future__ import annotations

import json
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
    for batch in sorted(job.glob("batch-*.json")):
        n = batch.stem.split("-")[1]
        ids = [it["id"] for it in json.loads(batch.read_text())["items"]]
        answer = {"judgments": [_good(i, **scores) for i in ids]}
        (job / f"answer-{n}-{judge_name}.json").write_text(json.dumps(answer))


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
    batches = write_judge_job(job, cands, ["sonnet"], JudgeCache(tmp_path / "c.jsonl"), seed=1)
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
    )
    assert [p.read_text() for p in again] == [p.read_text() for p in batches]
    other = write_judge_job(
        tmp_path / "j3", cands, ["sonnet"], JudgeCache(tmp_path / "e.jsonl"), seed=2
    )
    assert [p.read_text() for p in other] != [p.read_text() for p in batches]


def test_the_same_pair_from_two_settings_is_judged_once(tmp_path: Path) -> None:
    items = ITEMS[:2]
    rows = [_row(it.id, "Same English.") for it in items]
    cands = run_candidates("runs/a", items, rows) + run_candidates("runs/b", items, rows[:1])
    job = tmp_path / "job"
    write_judge_job(job, cands, ["sonnet"], JudgeCache(tmp_path / "c.jsonl"))
    items_sent = json.loads((job / "batch-001.json").read_text())["items"]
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
        prompt = (job / f"prompt-001-{name}.txt").read_text()
        assert RUBRIC in prompt
        assert str((job / "batch-001.json").resolve()) in prompt
        assert str((job / f"answer-001-{name}.json").resolve()) in prompt
        assert "key.json" not in prompt


def test_empty_english_is_not_sent_and_scores_one(tmp_path: Path) -> None:
    items = [_item("t:1", "Een zin."), _item("t:2", "Nog een zin.")]
    rows = [_row("t:1", "", rejected=True), _row("t:2", "Another sentence.")]
    job = tmp_path / "judging" / "j"
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    write_judge_job(job, run_candidates("runs/baseline", items, rows), ["sonnet"], cache)
    sent = json.loads((job / "batch-001.json").read_text())["items"]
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
    assert (
        write_judge_job(
            tmp_path / "judging" / "j2", run_candidates("runs/a", items, rows), ["sonnet"], reread
        )
        == []
    )
    # another judge has not seen them yet
    assert (
        len(
            write_judge_job(
                tmp_path / "judging" / "j3",
                run_candidates("runs/a", items, rows),
                ["haiku"],
                reread,
            )
        )
        == 1
    )


def test_missing_and_invalid_answers_are_reported(tmp_path: Path) -> None:
    items = ITEMS
    rows = [_row(it.id, f"English {k}.") for k, it in enumerate(items)]
    cache = JudgeCache(tmp_path / "judge-cache.jsonl")
    job = tmp_path / "judging" / "j"
    write_judge_job(job, run_candidates("runs/a", items, rows), ["sonnet"], cache)
    ids = [it["id"] for it in json.loads((job / "batch-001.json").read_text())["items"]]
    bad = {"judgments": [_good(i) for i in ids[1:]]}
    (job / "answer-001-sonnet.json").write_text(json.dumps(bad))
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
    (job / "answer-001-sonnet.json").write_text("Here you go: {")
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


def test_translate_batches_keep_reading_order_and_the_reader_is_strict(tmp_path: Path) -> None:
    items = [
        _item("story:s:1", "Twee.", source="story", doc="story:s", para=0, idx=1),
        _item("story:s:0", "Een.", source="story", doc="story:s", para=0, idx=0),
        _item("tatoeba:3", "Drie."),
    ]
    job = tmp_path / "ai-jobs" / "t"
    batches = write_translate_job(job, items, size=2)
    first = json.loads(batches[0].read_text())["items"]
    assert first == [{"id": "story:s:0", "nl": "Een."}, {"id": "story:s:1", "nl": "Twee."}]
    prompt = (job / "prompt-001.txt").read_text()
    assert (
        str(batches[0].resolve()) in prompt and str((job / "answer-001.json").resolve()) in prompt
    )
    ids = ["story:s:0", "story:s:1"]
    for bad in (
        {"translations": [{"id": "story:s:0", "en": "One."}]},
        {"translations": [{"id": "story:s:0", "en": "One."}, {"id": "story:s:1", "en": ""}]},
        {
            "translations": [
                {"id": "story:s:0", "en": "One."},
                {"id": "story:s:1", "en": "Two.", "x": 1},
            ]
        },
        {
            "translations": [
                {"id": "story:s:0", "en": "One."},
                {"id": "story:s:1", "en": "Two."},
                {"id": "z", "en": "Z."},
            ]
        },
    ):
        with pytest.raises(AnswerError):
            validate_translations(bad, ids)
    (job / "answer-001.json").write_text(
        json.dumps(
            {"translations": [{"id": "story:s:1", "en": "Two."}, {"id": "story:s:0", "en": "One."}]}
        )
    )
    out = tmp_path / "ai" / "sonnet" / "english.jsonl"
    report = merge_translate_job(job, out, model="sonnet")
    assert report["missing"] == ["batch-002"]
    rows = [json.loads(x) for x in out.read_text().splitlines()]
    assert {r["id"]: r["en"] for r in rows} == {"story:s:0": "One.", "story:s:1": "Two."}
    assert all(r["model"] == "sonnet" and r["via"] == "claude-code-subagent" for r in rows)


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
    assert (job / "prompt-001-sonnet.txt").exists()
    _answer_all(job, "sonnet")
    mt_bench.main(["judge-merge", "--dir", str(tmp_path), "--job", "j1"])
    out = (run_dir / "judge-sonnet.jsonl").read_text().splitlines()
    assert len(out) == 4
    mt_bench.main(
        ["judge-agree", str(run_dir / "judge-sonnet.jsonl"), str(run_dir / "judge-sonnet.jsonl")]
    )
