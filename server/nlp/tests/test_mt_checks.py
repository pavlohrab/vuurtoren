"""The translation checks the app ships (Gate 3 kept none; the candidates are in mt_eval)."""

from __future__ import annotations

from vuurtoren_nlp.align import AttentionResult
from vuurtoren_nlp.mt_checks import CHECKS, KEPT_CHECKS, flags_for

SOURCE = "De kat ving een muis."
RES = AttentionResult(
    "The cat caught a mouse.",
    ["▁De", "▁kat", "▁ving", "▁een", "▁muis", "."],
    ["▁The", "▁cat", "▁caught", "▁a", "▁mouse", "."],
    [[0.9 if s == t else 0.02 for s in range(7)] for t in range(6)],
)


def test_gate_3_kept_no_check() -> None:
    assert KEPT_CHECKS == ()
    assert set(KEPT_CHECKS) <= set(CHECKS)


def test_flags_for_a_clean_translation_is_empty() -> None:
    assert flags_for(SOURCE, RES, "The cat caught a mouse.") == []


def test_flags_for_an_empty_translation_is_rejected() -> None:
    assert flags_for(SOURCE, RES, "") == ["rejected"]
    assert flags_for(SOURCE, RES, "  ") == ["rejected"]
