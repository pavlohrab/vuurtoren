"""Candidate checks that flag a bad sentence translation (Stage 3 of the translations work).

Each check reads one :class:`CheckInput` and returns True when it thinks the translation is
bad. :mod:`mt_eval.checks_eval` fits the :class:`Thresholds` on the build half and scores the
checks on the test half. Gate 3 (20 Dec 2026) kept none, so they stay here for measurement and
the app's :mod:`vuurtoren_nlp.mt_checks` ships none of them. The defaults are placeholders.

A check whose input is missing (``readings`` without ``alone``, ``round_trip`` without
``back``, ``coverage`` without attention) does not fire.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from wordfreq import zipf_frequency

from vuurtoren_nlp.align import AttentionResult
from vuurtoren_nlp.pairs import pair_sentence
from vuurtoren_nlp.translate import _WORD, plausible

CONTENT_ZIPF = 5.5
"""A word less frequent than this (wordfreq zipf) is a content word. A fixed general rule."""


@dataclass(frozen=True)
class CheckInput:
    source: str
    translation: str
    res: AttentionResult | None = None
    alone: str | None = None
    """The sentence translated without context."""
    back: str | None = None
    """The English translated back to Dutch."""


@dataclass(frozen=True)
class Thresholds:
    coverage: float = 0.25
    ratio_low: float = 0.5
    ratio_high: float = 2.5
    repeat_n: int = 3
    repeat_count: int = 3
    readings: float = 0.3
    round_trip: float = 0.3


def _words(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text)]


def _content(text: str, lang: str) -> set[str]:
    return {w for w in _words(text) if zipf_frequency(w, lang) < CONTENT_ZIPF}


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    return len(a & b) / len(a | b)


def _plausible(inp: CheckInput, th: Thresholds) -> bool:
    return not plausible(inp.source, inp.translation)


def _coverage(inp: CheckInput, th: Thresholds) -> bool:
    """Share of the source's content words with no English above ``th.coverage``."""
    if inp.res is None:
        return False
    matches = list(_WORD.finditer(inp.source))
    spans = [(m.start(), m.end()) for m in matches]
    words = pair_sentence(inp.res, inp.source, inp.translation, spans, [])["words"]
    content = [
        w
        for m, w in zip(matches, words, strict=True)
        if zipf_frequency(m.group().lower(), "nl") < CONTENT_ZIPF
    ]
    if not content:
        return False
    unpaired = sum(1 for w in content if w["pair"] is None)
    return unpaired / len(content) > th.coverage


def _length(inp: CheckInput, th: Thresholds) -> bool:
    """English words per Dutch word outside ``[th.ratio_low, th.ratio_high]``."""
    nl = len(_WORD.findall(inp.source))
    if nl == 0:
        return False
    ratio = len(_WORD.findall(inp.translation)) / nl
    return not th.ratio_low <= ratio <= th.ratio_high


def _repeat(inp: CheckInput, th: Thresholds) -> bool:
    """Some run of ``th.repeat_n`` words occurs at least ``th.repeat_count`` times."""
    words = _words(inp.translation)
    n = th.repeat_n
    runs = Counter(tuple(words[i : i + n]) for i in range(len(words) - n + 1))
    return any(c >= th.repeat_count for c in runs.values())


def _readings(inp: CheckInput, th: Thresholds) -> bool:
    """The English with and without context share few content words."""
    if inp.alone is None:
        return False
    overlap = _jaccard(_content(inp.translation, "en"), _content(inp.alone, "en"))
    return overlap < th.readings


def _round_trip(inp: CheckInput, th: Thresholds) -> bool:
    """The English translated back to Dutch shares few words with the source."""
    if inp.back is None:
        return False
    return _jaccard(set(_words(inp.source)), set(_words(inp.back))) < th.round_trip


CHECKS: dict[str, Callable[[CheckInput, Thresholds], bool]] = {
    "plausible": _plausible,
    "coverage": _coverage,
    "readings": _readings,
    "round_trip": _round_trip,
    "length": _length,
    "repeat": _repeat,
}


def run_checks(inp: CheckInput, names: Iterable[str], th: Thresholds) -> list[str]:
    """The checks of ``names`` that fire, in ``names`` order."""
    return [name for name in names if CHECKS[name](inp, th)]
