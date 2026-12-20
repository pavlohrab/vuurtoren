"""Stage 3: the checks fitted on the build half and scored on the test half."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.candidates import CheckInput  # noqa: E402
from mt_eval.checks_eval import GRIDS, Row, decide, fit, score  # noqa: E402

SOURCE = "een twee drie vier vijf zes zeven acht negen tien"


def _row(i: int, bad: bool, en_words: int, split: str = "build") -> Row:
    """A row whose English has ``en_words`` words for the 10-word Dutch source."""
    en = " ".join(["word"] * en_words)
    return Row(id=f"r{i}", split=split, bad=bad, inp=CheckInput(SOURCE, en))


def _length_rows() -> list[Row]:
    """10 bad: 5 at ratio 0.5, 5 at ratio 0.6. 100 good: 10 at 0.6 (only the loosest low bound
    0.7 flags them), 3 at 0.5, the rest at 1.0."""
    rows = [_row(i, True, 5) for i in range(5)]
    rows += [_row(i, True, 6) for i in range(5, 10)]
    rows += [_row(i, False, 6) for i in range(10, 20)]
    rows += [_row(i, False, 5) for i in range(20, 23)]
    rows += [_row(i, False, 10) for i in range(23, 110)]
    return rows


def test_fit_respects_false_flag_limit() -> None:
    rows = _length_rows()
    loosest = {"ratio_low": 0.7, "ratio_high": 1.6}
    assert score(rows, lambda r: r.inp.translation.count("word") / 10 < 0.7)["recall"] == 1.0
    got = fit(rows, "length", GRIDS["length"])
    assert got is not None
    assert got["params"] != loosest
    assert got["params"]["ratio_low"] == 0.6
    assert got["build"]["recall"] == 0.5
    assert got["build"]["false_rate"] == pytest.approx(3 / 100)


def test_fit_returns_none_when_no_point_qualifies() -> None:
    rows = [_row(i, True, 3) for i in range(5)] + [_row(i, False, 3) for i in range(5, 10)]
    assert fit(rows, "length", GRIDS["length"]) is None


def test_fit_uses_build_only() -> None:
    rows = _length_rows()
    noisy = [_row(1000 + i, False, 5, split="test") for i in range(50)]
    noisy += [_row(2000 + i, True, 10, split="test") for i in range(50)]
    assert fit(rows + noisy, "length", GRIDS["length"]) == fit(rows, "length", GRIDS["length"])


def test_score_math() -> None:
    rows = [Row(f"b{i}", "test", True, CheckInput("x", "x")) for i in range(10)]
    rows += [Row(f"g{i}", "test", False, CheckInput("x", "x")) for i in range(90)]
    flagged = {"b0", "b1", "b2", "b3", "g0", "g1", "g2"}
    got = score(rows, lambda r: r.id in flagged)
    assert got["n_bad"] == 10 and got["n_good"] == 90
    assert got["caught"] == 4 and got["false_flags"] == 3
    assert got["recall"] == 0.4
    assert got["false_rate"] == 3 / 90


def _test_rows() -> list[Row]:
    rows = [Row(f"b{i}", "test", True, CheckInput("x", "x")) for i in range(10)]
    return rows + [Row(f"g{i}", "test", False, CheckInput("x", "x")) for i in range(100)]


def test_union_drop_order() -> None:
    # a: recall 0.5, 5 % false; b: recall 0.3, 5 % false on other good rows -> union 10 %
    a = {"b0", "b1", "b2", "b3", "b4", "g0", "g1", "g2", "g3", "g4"}
    b = {"b5", "b6", "b7", "g5", "g6", "g7", "g8", "g9"}
    got = decide(_test_rows(), {"a": lambda r: r.id in a, "b": lambda r: r.id in b})
    assert got["passing"] == ["a", "b"]
    assert got["dropped"] == ["b"]
    assert got["kept"] == ["a"]
    assert got["union"]["recall"] == 0.5
    assert got["union"]["false_rate"] == 0.05


def test_a_check_under_the_limits_is_not_kept() -> None:
    low_recall = {"b0", "g0"}  # recall 0.1
    noisy = {f"b{i}" for i in range(10)} | {f"g{i}" for i in range(6)}  # 6 % false
    got = decide(
        _test_rows(), {"low": lambda r: r.id in low_recall, "noisy": lambda r: r.id in noisy}
    )
    assert got["kept"] == []
    assert got["union"] is None


def test_readings_is_not_kept_without_context() -> None:
    caught = {f"b{i}" for i in range(5)}
    got = decide(_test_rows(), {"readings": lambda r: r.id in caught})
    assert got["passing"] == ["readings"]
    assert got["kept"] == []
    got = decide(_test_rows(), {"readings": lambda r: r.id in caught}, context_shipped=True)
    assert got["kept"] == ["readings"]


def test_round_trip_needs_ten_points_on_top() -> None:
    a = {"b0", "b1", "b2", "g0"}
    small = {"b0", "b1", "b2", "b3", "g1"}  # adds 1 bad: +10 points, kept
    got = decide(_test_rows(), {"a": lambda r: r.id in a, "round_trip": lambda r: r.id in small})
    assert got["kept"] == ["a", "round_trip"]
    tiny = {"b0", "b1", "b2", "g1"}  # adds nothing
    got = decide(_test_rows(), {"a": lambda r: r.id in a, "round_trip": lambda r: r.id in tiny})
    assert got["kept"] == ["a"]
    assert got["round_trip_gain"] == 0.0
