"""Stage 3: the candidate checks of ``vuurtoren_nlp.mt_checks`` fitted on the build half and
scored once on the test half against the judge's acceptable call.

``fit`` picks, on the build rows only, the grid point that catches the largest share of
unacceptable translations while flagging at most ``max_false`` of the acceptable ones.
``decide`` applies the kept-rule, fixed before any test number was seen:

- a check passes when, on the test half, ``false_rate <= MAX_FALSE`` and ``recall >= MIN_RECALL``;
- ``readings`` is kept only when the shipped setting reads context (else scored, not kept);
- the union of the kept checks must have ``false_rate <= MAX_UNION_FALSE``, else the kept check
  with the lowest recall is dropped until it does;
- ``round_trip`` is kept only when it passes and, added to the union, raises its recall by at
  least ``ROUND_TRIP_GAIN`` with the union still within ``MAX_UNION_FALSE``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from itertools import product
from typing import Any

from vuurtoren_nlp.mt_checks import CHECKS, CheckInput, Thresholds

MAX_FALSE = 0.05
MIN_RECALL = 0.15
MAX_UNION_FALSE = 0.08
ROUND_TRIP_GAIN = 0.10


def _grid(**axes: list[Any]) -> list[dict[str, Any]]:
    keys = list(axes)
    return [dict(zip(keys, values, strict=True)) for values in product(*axes.values())]


GRIDS: dict[str, list[dict[str, Any]]] = {
    "plausible": [{}],
    "coverage": _grid(coverage=[0.1, 0.15, 0.2, 0.25, 0.3, 0.4]),
    "length": _grid(ratio_low=[0.4, 0.5, 0.6, 0.7], ratio_high=[1.6, 2.0, 2.5, 3.0]),
    "repeat": _grid(repeat_n=[2, 3, 4], repeat_count=[2, 3]),
    "readings": _grid(readings=[0.2, 0.3, 0.4, 0.5]),
    "round_trip": _grid(round_trip=[0.2, 0.3, 0.4, 0.5]),
}
"""Each check's grid of :class:`Thresholds` values; ``plausible`` has no parameter."""


@dataclass(frozen=True)
class Row:
    """One judged item: its half, whether the judge called it unacceptable, the check input."""

    id: str
    split: str
    bad: bool
    inp: CheckInput


def score(rows: list[Row], flagged: Callable[[Row], bool]) -> dict[str, Any]:
    """How many unacceptable rows ``flagged`` catches and how many acceptable ones it flags."""
    bad = [r for r in rows if r.bad]
    good = [r for r in rows if not r.bad]
    caught = sum(1 for r in bad if flagged(r))
    false_flags = sum(1 for r in good if flagged(r))
    return {
        "n_bad": len(bad),
        "n_good": len(good),
        "caught": caught,
        "false_flags": false_flags,
        "recall": caught / len(bad) if bad else 0.0,
        "false_rate": false_flags / len(good) if good else 0.0,
    }


def flag_of(name: str, params: Mapping[str, Any]) -> Callable[[Row], bool]:
    """Whether check ``name`` with ``params`` fires on a row."""
    check, th = CHECKS[name], Thresholds(**params)
    return lambda r: check(r.inp, th)


def fit(
    rows: list[Row], name: str, grid: list[dict[str, Any]], max_false: float = MAX_FALSE
) -> dict[str, Any] | None:
    """On the build rows, the grid point with the highest recall among those flagging at most
    ``max_false`` of acceptable rows (a tie goes to the lower false rate, then grid order):
    ``{"params", "build": score}``, or ``None`` when no point qualifies."""
    build = [r for r in rows if r.split == "build"]
    best: dict[str, Any] | None = None
    for params in grid:
        s = score(build, flag_of(name, params))
        if s["false_rate"] > max_false:
            continue
        if best is None or (s["recall"], -s["false_rate"]) > (
            best["build"]["recall"],
            -best["build"]["false_rate"],
        ):
            best = {"params": dict(params), "build": s}
    return best


def _union(rows: list[Row], flags: Mapping[str, Callable[[Row], bool]], names: list[str]):
    return score(rows, lambda r: any(flags[n](r) for n in names))


def decide(
    rows: list[Row],
    flags: Mapping[str, Callable[[Row], bool]],
    context_shipped: bool = False,
) -> dict[str, Any]:
    """The kept-rule on the test rows for the fitted checks in ``flags`` (see the module
    docstring). Returns each check's ``scores``, the ``passing`` and ``kept`` checks, those
    ``dropped`` for the union limit, the ``union`` score of the kept checks (``None`` when none
    is kept) and ``round_trip_gain`` (``None`` when round trip is not scored or does not pass)."""
    test = [r for r in rows if r.split == "test"]
    scores = {n: score(test, f) for n, f in flags.items()}
    passing = [
        n for n, s in scores.items() if s["false_rate"] <= MAX_FALSE and s["recall"] >= MIN_RECALL
    ]
    kept = [n for n in passing if n != "round_trip" and (n != "readings" or context_shipped)]
    dropped: list[str] = []
    while kept and _union(test, flags, kept)["false_rate"] > MAX_UNION_FALSE:
        lowest = min(reversed(kept), key=lambda n: scores[n]["recall"])
        kept.remove(lowest)
        dropped.append(lowest)
    gain = None
    if "round_trip" in passing:
        before = _union(test, flags, kept)["recall"] if kept else 0.0
        with_rt = _union(test, flags, [*kept, "round_trip"])
        gain = round(with_rt["recall"] - before, 6)
        if gain >= ROUND_TRIP_GAIN and with_rt["false_rate"] <= MAX_UNION_FALSE:
            kept.append("round_trip")
    return {
        "scores": scores,
        "passing": passing,
        "kept": kept,
        "dropped": dropped,
        "union": _union(test, flags, kept) if kept else None,
        "round_trip_gain": gain,
    }
