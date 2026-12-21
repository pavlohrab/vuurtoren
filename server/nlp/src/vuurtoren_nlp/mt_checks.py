"""Checks that flag a bad sentence translation, as the app ships them.

Gate 3 (20 Dec 2026) measured six candidate checks on the test half and kept none: no check
caught 15% of the unacceptable translations (see ``scripts/mt_eval/candidates.py``, where they
stay for measurement). So :data:`KEPT_CHECKS` is empty and :func:`flags_for` only marks an
empty (rejected) translation. A check kept by a later gate moves here with its threshold.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass

from vuurtoren_nlp.align import AttentionResult


@dataclass(frozen=True)
class CheckInput:
    source: str
    translation: str
    res: AttentionResult | None = None


@dataclass(frozen=True)
class Thresholds:
    """The frozen thresholds of the kept checks (none kept at Gate 3)."""


CHECKS: dict[str, Callable[[CheckInput, Thresholds], bool]] = {}

KEPT_CHECKS: tuple[str, ...] = ()
THRESHOLDS = Thresholds()

REJECTED = "rejected"
"""The flag of an empty translation (the model's English failed ``plausible``)."""


def run_checks(inp: CheckInput, names: Iterable[str], th: Thresholds) -> list[str]:
    """The checks of ``names`` that fire, in ``names`` order."""
    return [name for name in names if CHECKS[name](inp, th)]


def flags_for(source: str, res: AttentionResult, translation: str) -> list[str]:
    """The kept checks that fire on ``translation`` of ``source``, the cleaned text the model
    read (``res`` is its attention),
    plus ``"rejected"`` when the translation is empty."""
    if not translation.strip():
        return [REJECTED]
    return run_checks(CheckInput(source, translation, res), KEPT_CHECKS, THRESHOLDS)
