"""The nine reference pages as a regression set for the scan rules.

Run locally with the pages and the dictionary (both stay outside git)::

    VUURTOREN_SCAN_REF=<.plan/notes/mlkit/compare-2-data> \\
    VUURTOREN_DICT_PATH=<dictionary-nl.sqlite> uv run pytest tests/test_scan_regression.py -q -s
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from scan_ref import (
    CUTS,
    DERIVE,
    HEAD,
    HELD,
    MLKIT,
    combined_page,
    engine_words,
    mlkit_page,
    needs_engine,
    needs_ref,
    pct,
    prototype,
    row,
    table,
    toks,
    total,
    vocab,
)

from vuurtoren_nlp.lexicon import get_lexicon
from vuurtoren_nlp.scan_dutch import Thresholds, clear_caches
from vuurtoren_nlp.scan_layout import core
from vuurtoren_nlp.scan_pages import PageResult, read_layout
from vuurtoren_nlp.scan_read import reader

# the prototype's names for what Task 24 maps onto OcrFlag.reason
REASONS = {"number": "low", "digit in a word": "unknown", "low": "low", "unknown": "unknown",
           "hyphen": "hyphen"}  # fmt: skip
FURNITURE = {"running head or page number": "head"}


@pytest.fixture(autouse=True)
def real_dictionary() -> Iterator[None]:
    """Other tests swap the dictionary; these run on the one ``VUURTOREN_DICT_PATH`` names."""
    get_lexicon.cache_clear()
    clear_caches()
    yield
    get_lexicon.cache_clear()
    clear_caches()


def blocks(r: PageResult) -> list[dict[str, str]]:
    return [{"kind": k, "text": t} for k, t in r.blocks]


@needs_ref
@pytest.mark.parametrize("n", range(1, 10))
def test_the_port_gives_the_prototype_output(n: int) -> None:
    r = read_layout(mlkit_page(n), MLKIT)
    want = prototype(n)
    assert blocks(r) == want["blocks"]
    assert [{"kind": k, "text": t} for k, t in r.furniture] == [
        {"kind": FURNITURE.get(f["kind"], f["kind"]), "text": f["text"]} for f in want["furniture"]
    ]
    # the same repairs; a paragraph that B7 joins across columns is repaired as one, after the
    # join, so its repairs are not in the prototype's order
    assert sorted((x.rule, x.before, x.after, x.auto) for x in r.repairs) == sorted(
        (x["rule"], x["from"], x["to"], x["auto"]) for x in want["repairs"]
    )
    assert [(core(f.token.t), f.reason, f.suggestions) for f in r.flags] == [
        (f["word"], REASONS[f["reason"]], f["suggestions"]) for f in want["flags"]
    ]


def rows(pages: tuple[int, ...]) -> dict[str, object]:
    out = []
    for n in pages:
        r = read_layout(mlkit_page(n), MLKIT)
        out.append(row(n, blocks(r), [f.token.t for f in r.flags]))
    return total(out)


@needs_ref
def test_mlkit_words_score_as_in_compare_2() -> None:
    derive, held = rows(DERIVE), rows(HELD)
    print("\n" + HEAD)
    print(table("derivation pages (1, 2, 4, 6, 8, 9)", derive))
    print(table("held-out pages (3, 5, 7)", held))

    assert pct(derive["found"], derive["ref"]) == "88.2%"
    assert pct(derive["hyp"] - derive["wrong"], derive["hyp"]) == "90.2%"
    assert pct(derive["wer_edits"], derive["ref"]) == "12.9%"
    assert derive["title"] == "3/3"
    assert derive["blocks"]["paragraph"] == [29, 38]
    assert derive["blocks"]["list item"] == [27, 36]
    assert (derive["furn_left"], derive["furn_all"]) == (2, 74)

    assert pct(held["found"], held["ref"]) == "71.5%"
    assert pct(held["hyp"] - held["wrong"], held["hyp"]) == "76.3%"
    assert pct(held["wer_edits"], held["ref"]) == "30.1%"
    assert held["blocks"]["paragraph"] == [8, 17]
    assert held["blocks"]["list item"] == [18, 38]


# ------------------------------------------------------------------ the combined route (2b)


def measured_cuts() -> tuple[Thresholds, list[str]]:
    """The engine's thresholds from the derivation pages only (Task 29's rules).

    ``low``: the highest cut below which at most 1% of the right words lie; ``number`` the same
    over the right words with a digit; ``repair``: the lowest cut at which at least 95% of the
    repairs at or above it give a word of the reference. A right word is a token in the page's
    reference vocabulary.
    """
    right: list[float] = []
    digits: list[float] = []
    repairs: list[tuple[float, bool]] = []
    for n in DERIVE:
        page = combined_page(n)
        voc = vocab(n)
        for w in page.words:
            t = toks(w.text)
            if t and t[0] in voc:
                right.append(1.0 if w.conf is None else w.conf)
                if any(c.isdigit() for c in t[0]):
                    digits.append(1.0 if w.conf is None else w.conf)
        r = read_layout(page, Thresholds(repair=0.0, low=0.0, number=0.0))
        for x in r.repairs:
            if x.auto and x.conf is not None:
                repairs.append((x.conf, all(t in voc for t in toks(x.after))))

    def under(values: list[float], c: float) -> float:
        return sum(v < c for v in values) / max(1, len(values))

    def good(c: float) -> float:
        kept = [ok for conf, ok in repairs if conf >= c]
        return sum(kept) / len(kept) if kept else 1.0

    low = (
        max(c for c in CUTS if under(right, c) <= 0.01)
        if under(right, CUTS[0]) <= 0.01
        else CUTS[0]
    )
    number = (
        max(c for c in CUTS if under(digits, c) <= 0.01)
        if under(digits, CUTS[0]) <= 0.01
        else CUTS[0]
    )
    repair = min((c for c in CUTS if good(c) >= 0.95), default=CUTS[-1])
    lines = [
        "| cut | right words below | numbers below | repairs at or above, right |",
        "|---|---|---|---|",
    ]
    for c in CUTS:
        kept = [ok for conf, ok in repairs if conf >= c]
        lines.append(
            f"| {c:.2f} | {100 * under(right, c):.1f}% of {len(right)} | "
            f"{100 * under(digits, c):.1f}% of {len(digits)} | {sum(kept)}/{len(kept)} |"
        )
    return Thresholds(repair=repair, low=low, number=number), lines


@needs_ref
@needs_engine
def test_rapid_thresholds_follow_the_derivation_pages() -> None:
    th, lines = measured_cuts()
    print("\n" + "\n".join(lines))
    print(th)
    assert reader().thresholds == th


def combined_rows(pages: tuple[int, ...], hint: bool) -> tuple[dict[str, object], list]:
    out = []
    for n in pages:
        r = read_layout(combined_page(n, hint), reader().thresholds)
        out.append(row(n, blocks(r), [f.token.t for f in r.flags]))
    return total(out), out


@needs_ref
@needs_engine
def test_combined_route_on_the_held_out_pages() -> None:
    """Held-out gates (pages 3, 5, 7): words found and right at least those of the engine alone
    with the rules in compare-3 (92.4%, 93.7%), and a better reading order than the engine alone
    (same run, no hint; compare-3: 42.7%)."""
    held, per_held = combined_rows(HELD, True)
    alone, per_alone = combined_rows(HELD, False)
    derive, per_derive = combined_rows(DERIVE, True)
    derive_alone, _ = combined_rows(DERIVE, False)
    print("\n" + HEAD)
    print(table("combined, held out (3, 5, 7)", held))
    print(table("engine alone, held out", alone))
    print(table("combined, derivation (1, 2, 4, 6, 8, 9)", derive))
    print(table("engine alone, derivation", derive_alone))
    print("\n| page | WER / found, combined | engine alone | seconds to read |\n|---|---|---|---|")
    for r, a in zip(per_held + per_derive, per_alone + [None] * len(per_derive), strict=True):
        n = r["page"]
        alone_cell = f"{pct(a['wer_edits'], a['ref'])} / {pct(a['found'], a['ref'])}" if a else ""
        print(
            f"| {n} | {pct(r['wer_edits'], r['ref'])} / {pct(r['found'], r['ref'])} | "
            f"{alone_cell} | {engine_words(n)[1]:.1f} |"
        )

    found = held["found"] / held["ref"]
    right = (held["hyp"] - held["wrong"]) / held["hyp"]
    wer = held["wer_edits"] / held["ref"]
    assert round(100 * found, 1) >= 92.4
    assert round(100 * right, 1) >= 93.7
    assert wer < alone["wer_edits"] / alone["ref"]
    assert round(100 * wer, 1) < 42.7
