"""Synthetic scanned pages for the scan rule tests (layout, Dutch repairs, pages).

A page is ``PAGE_W`` x ``PAGE_H`` pixels. :func:`line` lays out one printed line in pixels and
returns its words with boxes in fractions of the page, as the phone sends them.
"""

from __future__ import annotations

import pytest

from vuurtoren_nlp.models import ScanPage, ScanWord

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
) -> list[ScanWord]:
    """One printed line: words left to right, each ``cw * len(word)`` wide, one ``cw`` between."""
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
            )
        )
        x += w + cw
    return out


def page(*lines: list[ScanWord], n: int = 1) -> ScanPage:
    return ScanPage(n=n, width=PAGE_W, height=PAGE_H, words=[w for ln in lines for w in ln])


def dictionary(monkeypatch: pytest.MonkeyPatch, words: set[str]) -> None:
    """``scan_dutch._in_dictionary`` answers from ``words`` only (CI has no Kaikki dictionary)."""
    from vuurtoren_nlp import scan_dutch

    monkeypatch.setattr(scan_dutch, "_in_dictionary", lambda w: w in words)
    monkeypatch.setattr(scan_dutch, "_has_dictionary", lambda: True)
