"""Candidate checks that flag a bad sentence translation (synthetic sentences)."""

from __future__ import annotations

import sys
from pathlib import Path

from vuurtoren_nlp.align import AttentionResult

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.candidates import CHECKS, CheckInput, Thresholds, run_checks  # noqa: E402

SOURCE = "De kat ving een muis."
SOURCE_PIECES = ["▁De", "▁kat", "▁ving", "▁een", "▁muis", "."]
TRANSLATION = "The cat caught a mouse."
TARGET_PIECES = ["▁The", "▁cat", "▁caught", "▁a", "▁mouse", "."]


def attention(argmax: list[int], n: int, peak: float = 0.9) -> list[list[float]]:
    return [[peak if s == a else (1 - peak) / n for s in range(n + 1)] for a in argmax]


def fake_result(argmax: list[int]) -> AttentionResult:
    return AttentionResult(
        TRANSLATION, SOURCE_PIECES, TARGET_PIECES, attention(argmax, len(SOURCE_PIECES))
    )


def test_repeat_fires_on_a_loop() -> None:
    th = Thresholds(repeat_n=3, repeat_count=3)
    loop = CheckInput("x", "the house of the house of the house of the town")
    plain = CheckInput("x", "the cat sat on the mat")
    assert CHECKS["repeat"](loop, th) is True
    assert CHECKS["repeat"](plain, th) is False


def test_length_bounds() -> None:
    source = "een twee drie vier vijf zes zeven acht negen tien"
    th = Thresholds(ratio_low=0.5)
    assert CHECKS["length"](CheckInput(source, "one two three"), th) is True
    ten = "one two three four five six seven eight nine ten"
    assert CHECKS["length"](CheckInput(source, ten), th) is False


def test_length_fires_above_the_upper_bound() -> None:
    th = Thresholds(ratio_high=2.5)
    assert CHECKS["length"](CheckInput("een twee", "one two three four five six"), th) is True


def test_coverage_counts_content_words_only() -> None:
    th = Thresholds(coverage=0.25)
    # Only "een" (a frequent function word) gets no English: "a" points at "muis".
    only_function = fake_result([0, 1, 2, 4, 4, 5])
    assert CHECKS["coverage"](CheckInput(SOURCE, TRANSLATION, res=only_function), th) is False
    # "ving" and "muis" get no English: two of the three content words.
    two_content = fake_result([0, 1, 0, 3, 3, 5])
    assert CHECKS["coverage"](CheckInput(SOURCE, TRANSLATION, res=two_content), th) is True


def test_missing_input_does_not_fire() -> None:
    th = Thresholds()
    assert CHECKS["readings"](CheckInput(SOURCE, TRANSLATION, alone=None), th) is False
    assert CHECKS["round_trip"](CheckInput(SOURCE, TRANSLATION, back=None), th) is False
    assert CHECKS["coverage"](CheckInput(SOURCE, TRANSLATION, res=None), th) is False


def test_readings_fires_when_the_two_readings_share_few_content_words() -> None:
    th = Thresholds(readings=0.3)
    same = CheckInput(SOURCE, TRANSLATION, alone="The cat caught the mouse.")
    other = CheckInput(SOURCE, TRANSLATION, alone="A dog chased birds.")
    assert CHECKS["readings"](same, th) is False
    assert CHECKS["readings"](other, th) is True


def test_round_trip_fires_when_the_back_translation_drifts() -> None:
    th = Thresholds(round_trip=0.3)
    close = CheckInput(SOURCE, TRANSLATION, back="De kat ving de muis.")
    far = CheckInput(SOURCE, TRANSLATION, back="Hij liep naar huis.")
    assert CHECKS["round_trip"](close, th) is False
    assert CHECKS["round_trip"](far, th) is True


def test_plausible_fires_on_dutch_output() -> None:
    th = Thresholds()
    assert CHECKS["plausible"](CheckInput(SOURCE, TRANSLATION), th) is False
    dutch = "Het weer was vandaag erg mooi en zonnig buiten."
    assert CHECKS["plausible"](CheckInput(SOURCE, dutch), th) is True


def test_run_checks_names() -> None:
    th = Thresholds()
    inp = CheckInput(
        "een twee drie vier vijf zes zeven acht negen tien",
        "the house of the house of the house of",
        back="Hij liep naar huis.",
    )
    names = ["round_trip", "readings", "repeat", "plausible", "length"]
    assert run_checks(inp, names, th) == ["round_trip", "repeat"]
    assert run_checks(inp, ["repeat", "round_trip"], th) == ["repeat", "round_trip"]
