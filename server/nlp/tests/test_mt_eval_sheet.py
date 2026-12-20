"""Pavlo's blind sheet: the sample from the test half, the sheet itself, and the agreement
check of a round. All sentences here are made up."""

from __future__ import annotations

import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mt_bench  # noqa: E402
from mt_eval.judge import RUBRIC_VERSION, acceptable, pair_key  # noqa: E402
from mt_eval.sheet import pick_sample, render_sheet  # noqa: E402
from mt_eval.testset import Item  # noqa: E402

SOURCES = ("vuurtoren", "story", "news", "tatoeba")
REPO = Path(__file__).resolve().parents[3]
BUCKET_WORDS = {"short": 6, "medium": 15, "long": 25}


def _item(id: str, source: str, bucket: str, split: str) -> Item:
    words = BUCKET_WORDS[bucket]
    return Item(
        id=id,
        nl=" ".join(["woord"] * (words - 1) + [id.replace(":", "-") + "."]),
        source=source,  # type: ignore[arg-type]
        level=None,
        words=words,
        bucket=bucket,  # type: ignore[arg-type]
        split=split,  # type: ignore[arg-type]
        doc=None,
        para=None,
        idx=None,
        ref_en=None,
        ref_kind="none",
        licence="CC BY 2.0 FR",
    )


def _row(id: str, en: str) -> dict[str, Any]:
    return {"id": id, "en": en, "mt": en, "rejected": not en, "cut_ok": None, "ms": 1.0}


def _items(per: int = 6) -> list[Item]:
    """``per`` items for each source, length and half."""
    return [
        _item(f"{s}:{b}:{h}:{k}", s, b, h)
        for s in SOURCES
        for b in BUCKET_WORDS
        for h in ("build", "test")
        for k in range(per)
    ]


def test_sample_is_test_only_and_mixed() -> None:
    items = _items(per=10)
    rows = [_row(it.id, f"English of {it.id}.") for it in items]
    test_ids = [it.id for it in items if it.split == "test"]
    exclude = set(test_ids[:5])
    rows[[r["id"] for r in rows].index(test_ids[7])]["en"] = ""  # nothing to rate

    ids = pick_sample(items, rows, n=40, seed=1, exclude=exclude)

    assert len(ids) == 40 == len(set(ids))
    by_id = {it.id: it for it in items}
    assert all(by_id[i].split == "test" for i in ids)
    assert not exclude & set(ids)
    assert test_ids[7] not in ids
    strata = Counter((by_id[i].source, by_id[i].bucket) for i in ids)
    assert len(strata) == len(SOURCES) * len(BUCKET_WORDS)
    assert max(strata.values()) - min(strata.values()) <= 1
    assert sum(by_id[i].bucket == "long" for i in ids) >= 12
    assert ids == pick_sample(items, rows, n=40, seed=1, exclude=exclude)
    assert ids != pick_sample(items, rows, n=40, seed=2, exclude=exclude)


def test_sample_fills_from_larger_groups_and_refuses_a_short_pool() -> None:
    items = [it for it in _items() if not (it.source == "news" and it.bucket == "long")]
    items += [_item("news:long:test:0", "news", "long", "test")]
    rows = [_row(it.id, "English.") for it in items]

    ids = pick_sample(items, rows, n=40, seed=1)

    assert len(set(ids)) == 40
    assert "news:long:test:0" in ids
    with pytest.raises(ValueError, match="only"):
        pick_sample(items, rows, n=200, seed=1)


ENTRIES = [
    ("De vuurtoren staat al eeuwen aan de kust.", "The lighthouse has stood on the coast."),
    ("Ze zei </script><b>niets</b> & ging weg.", "She said <i>nothing</i> & left."),
]


def test_sheet_is_blind() -> None:
    html = render_sheet(ENTRIES, round_no=3)

    assert "De vuurtoren staat al eeuwen aan de kust." in html
    assert "The lighthouse has stood on the coast." in html
    assert "Save my decisions" in html
    assert "pavlo-round-3.json" in html
    for hidden in ("baseline", "reason", "judge", "sonnet", "haiku", "tatoeba:", "news:"):
        assert hidden not in html.lower()
    # Text is data: nothing from a sentence can close the script or add markup.
    assert html.count("</script>") == html.count("<script")
    assert "<b>niets" not in html and "<i>nothing" not in html


def test_sheet_uses_the_judges_rubric() -> None:
    html = render_sheet(ENTRIES, round_no=1)

    assert f"version {RUBRIC_VERSION}" in html
    assert "nothing left out or added" in html
    assert "a clause missing or added" in html
    assert "slightly stiff" in html
    assert "every part means what the Dutch means" in html


def _write_round_inputs(tmp_path: Path, items: list[Item]) -> Path:
    (tmp_path / "testset.jsonl").write_text(
        "\n".join(json.dumps(it.__dict__) for it in items) + "\n"
    )
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    rows = [_row(it.id, f"English number {k}.") for k, it in enumerate(items)]
    (run_dir / "translations.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    return run_dir


def _entry_texts(html: str) -> list[str]:
    data = re.search(r'<script id="entries" type="application/json">(.*?)</script>', html, re.S)
    assert data
    return [e["nl"] for e in json.loads(data.group(1))]


def test_cli_sheet_writes_the_round_and_its_key(tmp_path: Path) -> None:
    items = _items(per=8)
    _write_round_inputs(tmp_path, items)
    by_id = {it.id: it for it in items}
    argv = ["sheet", "--dir", str(tmp_path), "--run", "baseline"]

    mt_bench.main([*argv, "--round", "1"])

    folder = tmp_path / "agreement" / "round-1"
    key = json.loads((folder / "key.json").read_text())
    assert len(key) == 40
    html = (folder / "sheet.html").read_text()
    assert _entry_texts(html) == [by_id[i].nl for i in key]
    assert not any(i in html for i in key)
    with pytest.raises(SystemExit):
        mt_bench.main([*argv, "--round", "1"])

    mt_bench.main([*argv, "--round", "2"])

    key2 = json.loads((tmp_path / "agreement" / "round-2" / "key.json").read_text())
    assert not set(key) & set(key2)


def _verdict_row(id: str, ok: bool) -> dict[str, Any]:
    v = {"complete": 5, "meaning": 5 if ok else 2, "natural": 5, "reason": "Fine."}
    return {"id": id, "judge": "sonnet", "rubric": RUBRIC_VERSION, **v, "acceptable": acceptable(v)}  # type: ignore[arg-type]


def _round_with_answers(tmp_path: Path, matches: int = 40, note: str | None = None) -> Path:
    """Round 1 made by ``sheet`` over synthetic items, a judge that calls every entry
    acceptable, and Pavlo's download (``pavlo.local.json``) agreeing on ``matches`` of 40."""
    run_dir = _write_round_inputs(tmp_path, _items(per=4))
    mt_bench.main(["sheet", "--dir", str(tmp_path), "--run", "baseline", "--round", "1"])
    folder = tmp_path / "agreement" / "round-1"
    ids = json.loads((folder / "key.json").read_text())
    judged = [_verdict_row(i, True) for i in ids] + [_verdict_row("tatoeba:99", False)]
    (run_dir / "judge-sonnet.jsonl").write_text("\n".join(json.dumps(r) for r in judged) + "\n")
    ratings = [
        {
            "n": n,
            "complete": 5,
            "meaning": 5,
            "natural": 5,
            "acceptable": n <= matches,
            "note": note,
        }
        for n in range(1, 41)
    ]
    answers = {"round": 1, "rubric": RUBRIC_VERSION, "ratings": ratings}
    (folder / "pavlo.local.json").write_text(json.dumps(answers))
    return folder


@pytest.mark.parametrize(("matches", "passed"), [(34, True), (33, False)])
def test_agree_round(tmp_path: Path, matches: int, passed: bool) -> None:
    folder = _round_with_answers(tmp_path, matches)

    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])

    out = json.loads((folder / "agreement.json").read_text())
    assert out["round"] == 1 and out["run"] == "baseline" and out["rated"] == 40
    sonnet = out["judges"]["sonnet"]
    assert sonnet["n"] == 40
    assert sonnet["rate"] == round(matches / 40, 4)
    assert sonnet["passed"] is passed


def test_agree_refuses_when_the_english_changed(tmp_path: Path) -> None:
    folder = _round_with_answers(tmp_path)
    changed = json.loads((folder / "key.json").read_text())[4]
    path = tmp_path / "runs" / "baseline" / "translations.jsonl"
    rows = [json.loads(x) for x in path.read_text().splitlines()]
    for r in rows:
        if r["id"] == changed:
            r["en"] = "A different English."
    path.write_text("\n".join(json.dumps(r) for r in rows) + "\n")

    with pytest.raises(SystemExit, match="entry 5"):
        mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])
    assert not (folder / "agreement.json").exists()


def test_agree_commits_no_news_note(tmp_path: Path) -> None:
    folder = _round_with_answers(tmp_path, note="Quotes the sentence.")
    key = json.loads((folder / "key.json").read_text())
    assert any(i.startswith("news:") for i in key)

    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])

    tracked = json.loads((folder / "pavlo.json").read_text())
    assert [r["n"] for r in tracked["ratings"]] == list(range(1, 41))
    for r in tracked["ratings"]:
        news = key[r["n"] - 1].startswith("news:")
        assert r["note"] == (None if news else "Quotes the sentence.")
    local = json.loads((folder / "pavlo.local.json").read_text())
    assert all(r["note"] == "Quotes the sentence." for r in local["ratings"])
    ignored = subprocess.run(
        [
            "git",
            "check-ignore",
            "-q",
            "measurements/translations/agreement/round-1/pavlo.local.json",
        ],
        cwd=REPO,
    )
    assert ignored.returncode == 0
    kept = subprocess.run(
        ["git", "check-ignore", "-q", "measurements/translations/agreement/round-1/pavlo.json"],
        cwd=REPO,
    )
    assert kept.returncode == 1


def _two_rounds(tmp_path: Path) -> tuple[list[str], Path]:
    _write_round_inputs(tmp_path, _items(per=8))
    argv = ["sheet", "--dir", str(tmp_path), "--run", "baseline"]
    mt_bench.main([*argv, "--round", "1"])
    mt_bench.main([*argv, "--round", "2"])
    return argv, tmp_path / "agreement" / "round-1"


def test_sheet_rewrite_rebuilds_only_the_page(tmp_path: Path) -> None:
    argv, folder = _two_rounds(tmp_path)
    key, html = ((folder / name).read_text() for name in ("key.json", "sheet.html"))
    pairs = folder / "pairs.json"
    before = (pairs.read_text(), pairs.stat().st_mtime_ns)
    (folder / "sheet.html").write_text("old")

    mt_bench.main([*argv, "--round", "1", "--rewrite"])

    assert (folder / "key.json").read_text() == key
    assert (folder / "sheet.html").read_text() == html
    assert (pairs.read_text(), pairs.stat().st_mtime_ns) == before


def test_sheet_rewrite_refuses_when_the_english_changed(tmp_path: Path) -> None:
    argv, folder = _two_rounds(tmp_path)
    changed = json.loads((folder / "key.json").read_text())[0]
    path = tmp_path / "runs" / "baseline" / "translations.jsonl"
    rows = [json.loads(x) for x in path.read_text().splitlines()]
    for r in rows:
        if r["id"] == changed:
            r["en"] = "A different English."
    path.write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    pairs = (folder / "pairs.json").read_text()
    (folder / "sheet.html").write_text("old")

    with pytest.raises(SystemExit, match="new round"):
        mt_bench.main([*argv, "--round", "1", "--rewrite"])
    assert (folder / "sheet.html").read_text() == "old"
    assert (folder / "pairs.json").read_text() == pairs


def test_done_mark_meets_contrast() -> None:
    html = render_sheet(ENTRIES, round_no=1)
    token = re.search(r"\.done \{[^}]*color: var\((--[a-z-]+)\)", html)
    assert token
    rule = re.search(token.group(1) + r": (#[0-9a-f]{6})", html)
    sheet = re.search(r"--sheet: (#[0-9a-f]{6})", html)
    assert rule and sheet

    def lum(hex_: str) -> float:
        rgb = [int(hex_[k : k + 2], 16) / 255 for k in (1, 3, 5)]
        lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]

    a, b = sorted((lum(rule.group(1)), lum(sheet.group(1))))
    assert (b + 0.05) / (a + 0.05) >= 4.5


def test_sheet_says_acceptable_is_his_own_call() -> None:
    html = render_sheet(ENTRIES, round_no=1)

    assert (
        "Acceptable: nothing important is left out or added, the meaning is right, "
        "and the English is clear."
    ) in html
    assert "Your own call" in html


def test_judge_batch_counts_batches_not_judges(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    items = [it for it in _items(per=3) if it.split == "test"][:30]
    _write_round_inputs(tmp_path, items)
    mt_bench.main(
        [
            "judge-batch",
            "--dir",
            str(tmp_path),
            "--job",
            "j",
            "--run",
            "baseline",
            "--split",
            "all",
            "--judges",
            "sonnet,haiku",
            "--size",
            "10",
        ]
    )
    assert "30 candidates, 6 batches" in capsys.readouterr().out


def test_agree_names_a_stand_in_rater_and_its_passes(tmp_path: Path) -> None:
    """Labels made by a stand-in rater from two judge passes: agreement.json names the
    rater, leaves the passes out of the judges, and gives the passes' agreement with each
    other and every judge pair's, over the round's entries only."""
    folder = _round_with_answers(tmp_path, matches=40)
    ids = json.loads((folder / "key.json").read_text())
    run_dir = tmp_path / "runs" / "baseline"

    def write(name: str, ok: list[bool]) -> None:
        rows = [{**_verdict_row(i, o), "judge": name} for i, o in zip(ids, ok, strict=True)]
        (run_dir / f"judge-{name}.jsonl").write_text("\n".join(json.dumps(r) for r in rows))

    write("pass-1", [True] * 40)
    write("pass-2", [n < 30 for n in range(40)])
    write("haiku", [n < 20 for n in range(40)])
    answers = json.loads((folder / "pavlo.local.json").read_text())
    answers.update(rater="stand-in (2 passes)", passes=["pass-1", "pass-2"])
    (folder / "pavlo.local.json").write_text(json.dumps(answers))

    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])

    out = json.loads((folder / "agreement.json").read_text())
    assert out["rater"] == "stand-in (2 passes)"
    assert sorted(out["judges"]) == ["haiku", "sonnet"]
    assert out["passes"]["judges"] == ["pass-1", "pass-2"]
    assert out["passes"]["agreement"]["rate"] == 0.75
    assert out["judge_pairs"]["haiku|sonnet"]["n"] == 40
    assert out["judge_pairs"]["haiku|sonnet"]["rate"] == 0.5
    assert json.loads((folder / "pavlo.json").read_text())["rater"] == "stand-in (2 passes)"


def test_agree_says_pavlo_when_no_rater_is_named(tmp_path: Path) -> None:
    folder = _round_with_answers(tmp_path)
    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])
    out = json.loads((folder / "agreement.json").read_text())
    assert out["rater"] == "pavlo" and "passes" not in out


def _rater_round(tmp_path: Path) -> tuple[Path, list[str]]:
    """Round 1 with judge `sonnet` (every entry acceptable), an old judge-file pass that
    must not count as a judge, and two rater passes made through the CLI: pass 1 says yes to
    all 40, pass 2 to the first 30 entries."""
    folder = _round_with_answers(tmp_path, matches=40)
    ids = json.loads((folder / "key.json").read_text())
    run_dir = tmp_path / "runs" / "baseline"
    old = [{**_verdict_row(i, False), "judge": "old-pass"} for i in ids]
    (run_dir / "judge-old-pass.jsonl").write_text("\n".join(json.dumps(r) for r in old))
    for name, seed, yes in (("rater-1", "7101", 40), ("rater-2", "7102", 30)):
        mt_bench.main(
            [
                "judge-batch",
                "--dir",
                str(tmp_path),
                "--job",
                f"r-{name}",
                "--rater",
                "--run",
                "baseline",
                "--split",
                "test",
                "--ids",
                str(folder / "key.json"),
                "--judges",
                name,
                "--seed",
                seed,
            ]
        )
        job = tmp_path / "judging" / f"r-{name}"
        blind = json.loads((job / "key.json").read_text())
        en_of = {
            r["id"]: r["en"]
            for r in map(json.loads, (run_dir / "translations.jsonl").read_text().splitlines())
        }
        nl_of = {
            r["id"]: r["nl"]
            for r in map(json.loads, (tmp_path / "testset.jsonl").read_text().splitlines())
        }
        wanted = {pair_key(nl_of[i], en_of[i]) for i in ids[:yes]}
        for batch in sorted((job / name).glob("batch-*.json")):
            n = batch.stem.split("-")[1]
            entries = json.loads(batch.read_text())["items"]
            ratings = [
                {"id": e["id"], "acceptable": blind["blind"][e["id"]] in wanted, "note": None}
                for e in entries
            ]
            (job / name / f"answer-{n}.json").write_text(json.dumps({"ratings": ratings}))
        mt_bench.main(["judge-merge", "--dir", str(tmp_path), "--job", f"r-{name}"])
    return folder, ids


def test_rater_passes_make_the_label_and_agree_takes_named_judges(tmp_path: Path) -> None:
    folder, ids = _rater_round(tmp_path)
    prompt = (tmp_path / "judging" / "r-rater-1" / "rater-1" / "prompt-001.txt").read_text()
    assert "your own call" in prompt and "rubric" not in prompt.lower()
    assert (tmp_path / "runs" / "baseline" / "rater-rater-2.jsonl").exists()

    mt_bench.main(
        [
            "rater-label",
            "--dir",
            str(tmp_path),
            "--round",
            "1",
            "--passes",
            "rater-1,rater-2",
            "--rater",
            "fable (2 passes, direct acceptable call)",
        ]
    )
    label = json.loads((folder / "pavlo.local.json").read_text())
    assert label["rater"] == "fable (2 passes, direct acceptable call)"
    assert label["passes"] == ["rater-1", "rater-2"]
    assert [r["acceptable"] for r in label["ratings"]] == [n <= 30 for n in range(1, 41)]
    assert [d["n"] for d in label["disagreements"]] == list(range(31, 41))

    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1", "--judges", "sonnet"])

    out = json.loads((folder / "agreement.json").read_text())
    assert out["rater"] == "fable (2 passes, direct acceptable call)"
    assert sorted(out["judges"]) == ["sonnet"]
    assert out["judges"]["sonnet"]["rate"] == 0.75
    assert out["passes"]["agreement"]["rate"] == 0.75
    assert out["judge_pairs"] == {}


def test_agree_leaves_out_the_passes_of_a_superseded_label(tmp_path: Path) -> None:
    """Judge files of passes named by a label kept in ``superseded-*/`` are not judges, so a
    plain ``agree --round 1`` gives the same judges as naming them."""
    folder, _ = _rater_round(tmp_path)
    old = folder / "superseded-old"
    old.mkdir()
    (old / "pavlo.json").write_text(json.dumps({"rater": "old", "passes": ["old-pass"]}))
    mt_bench.main(
        [
            "rater-label",
            "--dir",
            str(tmp_path),
            "--round",
            "1",
            "--passes",
            "rater-1,rater-2",
            "--rater",
            "fable (2 passes, direct acceptable call)",
        ]
    )

    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1"])
    plain = (folder / "agreement.json").read_text()
    mt_bench.main(["agree", "--dir", str(tmp_path), "--round", "1", "--judges", "sonnet"])

    assert sorted(json.loads(plain)["judges"]) == ["sonnet"]
    assert plain == (folder / "agreement.json").read_text()
