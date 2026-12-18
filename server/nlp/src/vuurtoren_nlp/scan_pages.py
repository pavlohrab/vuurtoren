"""A scan's pages into one text: layout (``scan_layout``), Dutch repairs (``scan_dutch``), flags.

The second half of the compare-2 prototype's ``process()`` (``.plan/notes/mlkit/
compare-2-data/rules.py``) and the step from pages to the ``OcrResult`` the check screen reads.
Title, headings and list items are blocks of their own; a paragraph that runs on into the next
column or onto the next page is joined (B7 in ``ocr-rules.md``), with A1 at the break. The
result lists the blocks, the furniture left out and the outline, with offsets in UTF-16 code
units.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace

from vuurtoren_nlp.cleanup import normalize_text
from vuurtoren_nlp.models import ScanPage
from vuurtoren_nlp.ocr_review import MAX_FLAGS
from vuurtoren_nlp.scan_dutch import (
    NEVER_FIRST,
    NEVER_SECOND,
    PFlag,
    Repair,
    Thresholds,
    Token,
    flags_of,
    listed,
    real,
    repair,
    tokens_of,
)
from vuurtoren_nlp.scan_layout import EDGE, Kind, Line, PageLayout, Para, core, layout_page
from vuurtoren_nlp.scan_text import _mean


@dataclass
class PageResult:
    """One page read: its blocks in reading order, the furniture left out, repairs and flags."""

    blocks: list[tuple[Kind, str]]
    furniture: list[tuple[str, str]]
    repairs: list[Repair]
    flags: list[PFlag]
    paras: list[Para]


def _runs_on(prev: Para, p: Para, log: list[Repair], repairs: bool) -> bool:
    """B7: ``p`` continues ``prev`` (next column or next page). Joins it into ``prev`` if so.

    Runs on the words as read, before the repairs, so that A7 does not take the half of a
    word broken at the column or page end for a word of its own ("gemeent" for "gemeend").
    """
    if p.kind != "para" or prev.kind != "para" or p.mark != prev.mark:
        return False
    a, b = prev.tokens, p.tokens
    if not (
        a
        and b
        and p.cw > 0
        and core(b[0].t)[:1].islower()
        and a[-1].t[-1:] not in ".!?:…'\""
        and abs(prev.cw / p.cw - 1) < 0.2
    ):
        return False
    ta, tb = a[-1].t, b[0].t
    ca, cb = core(ta), core(tb)
    if (
        repairs
        and ta == ta.rstrip(EDGE)
        and tb == tb.lstrip(EDGE)
        and ca.isalpha()
        and cb.isalpha()
        and listed(ca + cb)
        and len(ca + cb) >= 5
        and not (
            real(ca) and real(cb) and (ca.lower() in NEVER_FIRST or cb.lower() in NEVER_SECOND)
        )
    ):
        # the word between the punctuation before a's half and after b's half: "(huis" "deur),"
        joined = ta[: len(ta) - len(ta.lstrip(EDGE))] + ca + cb + tb[len(tb.rstrip(EDGE)) :]
        log.append(Repair("A1 line-end break", f"{ta} {tb}", joined, True, None))
        a[-1] = replace(
            a[-1],
            t=joined,
            conf=min(a[-1].conf, b[0].conf),
            words=a[-1].words + b[0].words,
            end=b[0].end,
            full=b[0].full,
        )
        b = b[1:]
    else:
        a[-1].end = False  # B7 decided: the line-end rule of the repairs does not join them
    prev.tokens = a + b
    prev.lines += p.lines
    return True


def _paras(page: ScanPage, log: list[Repair], repairs: bool) -> tuple[PageLayout, list[Para]]:
    """One page's paragraphs with their words as read, joined by B7 between its columns."""
    lay = layout_page(page)
    for p in lay.paras:
        p.tokens = tokens_of(p)
    merged: list[Para] = []
    for p in lay.paras:
        if merged and merged[-1].chain != p.chain and _runs_on(merged[-1], p, log, repairs):
            continue
        merged.append(p)
    return lay, merged


def read_layout(page: ScanPage, th: Thresholds, repairs: bool = True) -> PageResult:
    """One page: layout, B7 between its columns, repairs (or plain tokens), flags."""
    joins: list[Repair] = []
    lay, merged = _paras(page, joins, repairs)
    log: list[Repair] = []
    if repairs:
        for p in merged:
            repair(p, log, None, th)
    log += joins
    return PageResult(
        blocks=[(p.kind, " ".join(t.t for t in p.tokens)) for p in merged],
        furniture=[(ln.furniture, ln.text) for c in lay.chains for ln in c if ln.furniture],
        repairs=log,
        flags=[f for p in merged for f in flags_of(p, th)] if repairs else [],
        paras=merged,
    )


def _box(token: Token, sizes: dict[int, tuple[int, int]]) -> dict[str, float | int]:
    """The union of the token's words on their first line, in fractions of its page."""
    first = token.words[0]
    ws = [
        w for w in token.words if w.page == first.page and w.y0 < first.y1 and w.y1 > first.y0
    ] or [first]  # a zero-height first word overlaps nothing, itself included
    width, height = sizes[first.page]
    x0, y0 = min(w.x0 for w in ws), min(w.y0 for w in ws)
    x1, y1 = max(w.x1 for w in ws), max(w.y1 for w in ws)
    return {
        "page": first.page,
        "x": x0 / width,
        "y": y0 / height,
        "w": (x1 - x0) / width,
        "h": (y1 - y0) / height,
    }


def _u16(text: str) -> int:
    """Length of ``text`` in UTF-16 code units."""
    return len(text.encode("utf-16-le")) // 2


def _left_out(lay: PageLayout) -> list[tuple[int, str, str, list[Line]]]:
    """The page's furniture as (reading position, reason, text, lines): the lines of one
    column block next to each other with one reason (and one detector region) are one."""
    groups: list[tuple[int, str, list[Line]]] = []
    pos = 0
    for chain in lay.chains:
        prev: Line | None = None
        for ln in chain:
            pos += 1
            if not ln.furniture:
                prev = None
                continue
            if prev is not None and (prev.furniture, prev.region) == (ln.furniture, ln.region):
                groups[-1][2].append(ln)
            else:
                groups.append((pos, ln.furniture, [ln]))
            prev = ln
    return [
        (pos, reason, normalize_text(" ".join(ln.text for ln in lines)), lines)
        for pos, reason, lines in groups
    ]


def _positions(lay: PageLayout) -> dict[int, int]:
    """Each line's reading position on its page (``id`` of the line -> position)."""
    out: dict[int, int] = {}
    for chain in lay.chains:
        for ln in chain:
            out[id(ln)] = len(out) + 1
    return out


def _lines_box(lines: list[Line], page: int, width: int, height: int) -> dict[str, float | int]:
    x0, y0 = min(ln.x0 for ln in lines), min(ln.y0 for ln in lines)
    x1, y1 = max(ln.x1 for ln in lines), max(ln.y1 for ln in lines)
    return {
        "page": page,
        "x": x0 / width,
        "y": y0 / height,
        "w": (x1 - x0) / width,
        "h": (y1 - y0) / height,
    }


def run_scan_pages(
    pages: Sequence[ScanPage], lang: str, review: bool, th: Thresholds
) -> dict[str, object]:
    """The ``OcrResult`` dict for a scan's pages: text in reading order, title, flags, blocks,
    left-out blocks and outline.

    Each block's text goes through :func:`normalize_text`; blocks are joined by a blank line.
    ``confidence`` is the mean confidence of the words kept in the text. With ``review`` each
    review page has an empty ``image`` (the phone shows its own photo) and every flag points
    into the final text.
    """
    ordered = sorted(pages, key=lambda p: p.n)
    sizes = {p.n: (p.width, p.height) for p in ordered}
    log: list[Repair] = []
    paras: list[Para] = []
    lays: list[PageLayout] = []
    for page in ordered:
        lay, merged = _paras(page, log, True)
        lays.append(lay)
        for i, p in enumerate(merged):
            if i == 0 and paras and _runs_on(paras[-1], p, log, True):
                continue
            paras.append(p)
    for p in paras:
        repair(p, log, None, th)

    parts: list[str] = []
    title: str | None = None
    flags: list[dict[str, object]] = []
    blocks: list[dict[str, object]] = []
    positions = {k: v for lay in lays for k, v in _positions(lay).items()}
    starts16: list[tuple[int, int, int, int]] = []  # page, reading position, start, end (UTF-16)
    offset = 0
    offset16 = 0
    for p in paras:
        starts: dict[int, tuple[int, str]] = {}
        pieces: list[str] = []
        pos = offset
        for t in p.tokens:
            norm = normalize_text(t.t)
            if not norm:
                continue
            if pieces:
                pos += 1
            starts[id(t)] = (pos, norm)
            pieces.append(norm)
            pos += len(norm)
        if not pieces:
            continue
        block = " ".join(pieces)
        if p.kind == "title" and title is None:
            title = block
        for f in flags_of(p, th):
            at = starts.get(id(f.token))
            word = core(at[1]) if at else ""
            if not at or not word:
                continue
            start = at[0] + at[1].find(word)
            flags.append(
                {
                    "start": start,
                    "end": start + len(word),
                    "word": word,
                    "reason": f.reason,
                    "conf": f.token.conf,
                    "suggestions": f.suggestions,
                    "box": _box(f.token, sizes),
                }
            )
        parts.append(block)
        first = p.lines[0]
        n = first.words[0].page
        entry: dict[str, object] = {"page": n, "kind": p.kind, "text": block, "offset": offset16}
        if p.mark is not None:
            entry["mark"] = p.mark
        blocks.append(entry)
        starts16.append((n, positions[id(first)], offset16, offset16 + _u16(block)))
        offset += len(block) + 2
        offset16 += _u16(block) + 2

    left_out: list[dict[str, object]] = []
    end = 0  # the end of the last block of the pages so far
    for lay in lays:
        mine = [s for s in starts16 if s[0] == lay.n]
        if mine:
            end = mine[-1][3]
        for pos, reason, text, lines in _left_out(lay):
            if not text:
                continue
            at = next((s[2] for s in mine if s[1] > pos), end)
            box = _lines_box(lines, lay.n, lay.width, lay.height)
            left_out.append({"page": lay.n, "reason": reason, "text": text, "box": box, "at": at})

    kept = [w.conf for p in paras for t in p.tokens for w in t.words]
    out: dict[str, object] = {
        "text": "\n\n".join(parts),
        "confidence": round(sum(kept) / len(kept), 3) if kept else 0.0,
        "pages": len(ordered),
        "blocks": blocks,
        "left_out": left_out,
        "outline": [
            {"level": 1 if b["kind"] == "title" else 2, "text": b["text"], "char": b["offset"]}
            for b in blocks
            if b["kind"] in ("title", "heading")
        ],
    }
    if title is not None:
        out["title"] = title
    if review:
        out["review"] = {
            "pages": [
                {
                    "n": p.n,
                    "confidence": _mean([w.conf for w in p.words]),
                    "image": "",
                    "width": p.width,
                    "height": p.height,
                }
                for p in ordered
            ],
            "flags": flags[:MAX_FLAGS],
        }
    return out
