"""The nine reference pages as a regression set for the scan rules.

Run locally with the pages and the dictionary (both stay outside git)::

    VUURTOREN_SCAN_REF=<.plan/notes/mlkit/compare-2-data> \\
    VUURTOREN_DICT_PATH=<dictionary-nl.sqlite> uv run pytest tests/test_scan_regression.py -q -s
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from scan_ref import (
    DERIVE,
    HEAD,
    HELD,
    MLKIT,
    mlkit_page,
    needs_ref,
    pct,
    prototype,
    row,
    table,
    total,
)

from vuurtoren_nlp.lexicon import get_lexicon
from vuurtoren_nlp.scan_dutch import clear_caches
from vuurtoren_nlp.scan_layout import core
from vuurtoren_nlp.scan_pages import PageResult, read_layout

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
