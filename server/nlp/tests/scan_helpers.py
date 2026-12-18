"""Synthetic scanned pages for the scan rule tests (layout, Dutch repairs, pages).

A page is ``PAGE_W`` x ``PAGE_H`` pixels. :func:`line` lays out one printed line in pixels and
returns its words with boxes in fractions of the page, as the phone sends them.
"""

from __future__ import annotations

import pytest

from vuurtoren_nlp.models import ScanPage, ScanRegion, ScanWord

PAGE_W = 2000
PAGE_H = 2800


def line(
    text: str,
    x: float,
    y: float,
    *,
    block: int,
    line: int,
    h: float = 30,
    cw: float = 15,
    conf: float = 0.9,
    region: int | None = None,
) -> list[ScanWord]:
    """One printed line: words left to right, each ``cw * len(word)`` wide, one ``cw`` between;
    ``region`` is the index of the page's region that holds it."""
    out: list[ScanWord] = []
    for word in text.split():
        w = cw * len(word)
        out.append(
            ScanWord(
                text=word,
                conf=conf,
                x=x / PAGE_W,
                y=y / PAGE_H,
                w=w / PAGE_W,
                h=h / PAGE_H,
                block=block,
                line=line,
                region=region,
            )
        )
        x += w + cw
    return out


def page(*lines: list[ScanWord], n: int = 1, regions: list[ScanRegion] | None = None) -> ScanPage:
    return ScanPage(
        n=n,
        width=PAGE_W,
        height=PAGE_H,
        words=[w for ln in lines for w in ln],
        regions=regions or [],
        layout="pp-doclayoutv4" if regions else None,
    )


def region(label: str, x0: float, y0: float, x1: float, y1: float) -> ScanRegion:
    """A detector region from ``x0, y0`` to ``x1, y1`` in pixels."""
    return ScanRegion(
        label=label,
        score=0.9,
        x=x0 / PAGE_W,
        y=y0 / PAGE_H,
        w=(x1 - x0) / PAGE_W,
        h=(y1 - y0) / PAGE_H,
    )


def dictionary(monkeypatch: pytest.MonkeyPatch, words: set[str]) -> None:
    """``scan_dutch._in_dictionary`` answers from ``words`` only (CI has no Kaikki dictionary)."""
    from vuurtoren_nlp import scan_dutch

    monkeypatch.setattr(scan_dutch, "_in_dictionary", lambda w: w in words)
    monkeypatch.setattr(scan_dutch, "_has_dictionary", lambda: True)
