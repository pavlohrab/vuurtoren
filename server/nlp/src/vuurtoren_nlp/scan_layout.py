"""Reading order, furniture, paragraphs and headings of a scanned page, from the word boxes.

Port of the compare-2 prototype (``.plan/notes/mlkit/compare-2-data/rules.py``) with its
constants and rule order unchanged; the evidence for each rule is in
``.plan/notes/mlkit/ocr-rules.md``. Rule names B1-B8 are that file's. Every size is measured in
line heights (``h``) or character widths (``cw``), so the rules do not depend on the photo's
resolution. Boxes are in pixels: the phone's page fractions times the page size.

With the layout detector's regions (``ScanPage.regions``) the detector decides inside its
regions which lines are headings, page furniture or captions (:func:`layout_page`); outside
every region the rules decide as without it.
"""

from __future__ import annotations

import re
import statistics
from collections.abc import Callable, Hashable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal, cast

from vuurtoren_nlp.models import ScanPage

if TYPE_CHECKING:
    from vuurtoren_nlp.scan_dutch import Token

Kind = Literal["title", "heading", "list", "para"]
Mark = Literal["caption", "footnote", "aside"]

REASONS = (
    "head", "sideways", "address", "code", "label", "logo", "noise", "header", "footer", "number"
)  # fmt: skip
"""Every furniture kind a line can get, so every reason a left-out block can have: the rules'
kinds (:func:`mark_furniture`) and the detector's page-edge classes (:func:`edge_reason`)."""


def edge_reason(label: str) -> str:
    """The furniture kind of a line in a detector page-edge region (``layout_detect.DROP``):
    the label, with ``header_image`` and ``footer_image`` as ``header`` and ``footer``."""
    return label.removesuffix("_image")


@dataclass
class LWord:
    """One word with its box in pixels; ``conf`` is 0..1 (1.0 when the phone had none)."""

    text: str
    conf: float
    x0: float
    y0: float
    x1: float
    y1: float
    block: int
    line: int
    page: int = 1
    region: int | None = None
    """Index of the detector region that holds the word (``ScanWord.region``)."""

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2

    @property
    def h(self) -> float:
        return self.y1 - self.y0


@dataclass
class Line:
    """A printed line: its words left to right (top to bottom when ``vertical``)."""

    words: list[LWord]
    vertical: bool = False
    furniture: str = ""
    """Empty for text, else one of :data:`REASONS`."""
    right: float = 0.0
    """The right edge of its column block (set by :func:`layout_page`)."""

    @property
    def x0(self) -> float:
        return min(w.x0 for w in self.words)

    @property
    def x1(self) -> float:
        return max(w.x1 for w in self.words)

    @property
    def y0(self) -> float:
        return min(w.y0 for w in self.words)

    @property
    def y1(self) -> float:
        return max(w.y1 for w in self.words)

    @property
    def h(self) -> float:
        hs = [w.h for w in self.words if len(w.text) >= 2] or [w.h for w in self.words]
        return statistics.median(hs)

    @property
    def cw(self) -> float:
        """Mean width of a character: a size measure that a slanted line does not inflate."""
        return sum(w.x1 - w.x0 for w in self.words) / max(1, sum(len(w.text) for w in self.words))

    @property
    def text(self) -> str:
        return " ".join(w.text for w in self.words)

    @property
    def region(self) -> int | None:
        """The detector region that holds most of the line's letters (``None``: none does)."""
        votes: dict[int | None, int] = {}
        for w in self.words:
            votes[w.region] = votes.get(w.region, 0) + len(w.text)
        return max(votes, key=lambda r: (votes[r], r is None))  # a tie keeps the rules

    def cy_at(self, xa: float, xb: float) -> float:
        """The line's height on the page between two x positions (curved pages)."""
        ws = [w for w in self.words if w.x1 > xa and w.x0 < xb] or self.words
        return statistics.mean(w.cy for w in ws)


def words_of(page: ScanPage) -> list[LWord]:
    """The page's words with pixel boxes, in the order the phone sent them."""
    width, height = page.width, page.height
    return [
        LWord(
            w.text,
            1.0 if w.conf is None else w.conf,
            w.x * width,
            w.y * height,
            (w.x + w.w) * width,
            (w.y + w.h) * height,
            w.block,
            w.line,
            page.n,
            w.region,
        )
        for w in page.words
    ]


def xov(a: Line, b: Line) -> float:
    """Horizontal overlap as a share of the narrower line."""
    o = min(a.x1, b.x1) - max(a.x0, b.x0)
    return o / max(1.0, min(a.x1 - a.x0, b.x1 - b.x0))


def yov(a: Line, b: Line) -> float:
    """Vertical overlap of two lines where they are near each other, as a share of a line."""
    xa, xb = max(a.x0, b.x0) - 200, min(a.x1, b.x1) + 200
    ca, cb = a.cy_at(xa, xb), b.cy_at(xa, xb)
    return 1.0 - abs(ca - cb) / max(1.0, min(a.h, b.h))


# B1 ------------------------------------------------------------------------- lines


def build_lines(words: list[LWord]) -> list[Line]:
    """B1: ML Kit's lines, with the pieces of one printed line put back together."""
    by: dict[tuple[int, int], list[LWord]] = {}
    for w in words:
        by.setdefault((w.block, w.line), []).append(w)
    lines = [Line(sorted(ws, key=lambda w: w.x0)) for ws in by.values()]
    for ln in lines:
        ws = ln.words
        if len(ws) >= 2:
            dy = abs(ws[-1].cy - ws[0].cy)
            dx = abs((ws[-1].x0 + ws[-1].x1) / 2 - (ws[0].x0 + ws[0].x1) / 2)
            ln.vertical = dy > 2 * dx
            if ln.vertical:
                ln.words = sorted(ws, key=lambda w: w.y0)
        else:
            w = ws[0]
            ln.vertical = len(w.text) >= 4 and w.h > 2.0 * (w.x1 - w.x0)
    block_right: dict[int, float] = {}
    block_lines: dict[int, int] = {}
    for ln in lines:
        b = ln.words[0].block
        block_right[b] = max(block_right.get(b, 0.0), ln.x1)
        block_lines[b] = block_lines.get(b, 0) + 1
    merged = True
    while merged:
        merged = False
        lines.sort(key=lambda ln: (ln.y0, ln.x0))
        for i, a in enumerate(lines):
            if a.vertical:
                continue
            for b in lines[i + 1 :]:
                if b.vertical or b.y0 > a.y1:
                    continue
                left, right = (a, b) if a.x0 <= b.x0 else (b, a)
                same = left.words[0].block == right.words[0].block
                if yov(left, right) < (0.5 if same else 0.35):
                    continue
                gap = right.x0 - left.x1
                h = min(left.h, right.h)
                # across blocks only when the right piece is a block of its own (one line) and
                # the left piece stops short of its block's edge or is alone too: never two
                # columns of text
                lb, rb = left.words[0].block, right.words[0].block
                short = left.x1 < block_right[lb] - 2 * h or block_lines[lb] == 1
                alone = block_lines[rb] == 1 and not any(
                    # the right piece heads a column of its own (a table column): leave it
                    o is not right and 0 < o.y0 - right.y0 < 2.5 * h and abs(o.x0 - right.x0) < h
                    for o in lines
                )
                if (same and gap < 1.5 * h) or (
                    not same and short and alone and -0.5 * h < gap < 6 * h
                ):
                    keep = list(left.words)
                    for w in right.words:
                        # the same print read twice ("eind:" in two pieces): keep one. The
                        # same print overlaps both ways, over half the smaller box across and
                        # down; words of two printed rows (a chart) overlap across only.
                        dup = [
                            k
                            for k in keep
                            if min(k.x1, w.x1) - max(k.x0, w.x0)
                            > 0.5 * min(k.x1 - k.x0, w.x1 - w.x0)
                            and min(k.y1, w.y1) - max(k.y0, w.y0) > 0.5 * min(k.h, w.h)
                        ]
                        if dup and gap < 0:
                            k = dup[0]
                            # When each lies mostly in the other, the surer reading stays.
                            # Otherwise one is a piece of the other (a letter read again at a
                            # word's end, "gingen" and "n", or a word's start, "gi" and
                            # "gingen"), and the wider word stays.
                            whole = min(k.x1, w.x1) - max(k.x0, w.x0) > 0.5 * max(
                                k.x1 - k.x0, w.x1 - w.x0
                            )
                            better = w.conf > k.conf if whole else w.x1 - w.x0 > k.x1 - k.x0
                            if better:
                                keep[keep.index(k)] = w
                        else:
                            keep.append(w)
                    left.words = sorted(keep, key=lambda w: w.x0)
                    lines.remove(right)
                    merged = True
                    break
            if merged:
                break
    return lines


# B2 ------------------------------------------------------------------------- reading order


def chain_lines(lines: list[Line]) -> list[list[Line]]:
    """Column blocks: a line joins the line right above it when each is the other's only one."""
    flat = [ln for ln in lines if not ln.vertical]

    def below(a: Line) -> list[Line]:
        cands = []
        for b in flat:
            if b is a or xov(a, b) < 0.3:
                continue
            xa, xb = max(a.x0, b.x0), min(a.x1, b.x1)
            d = b.cy_at(xa, xb) - a.cy_at(xa, xb)
            if d > 0.4 * min(a.h, b.h):
                cands.append((d, b))
        if not cands:
            return []
        dmin = min(d for d, _ in cands)
        near = [b for d, b in cands if d <= dmin + 0.6 * a.h]
        return near if dmin < 3.2 * max(a.h, min(b.h for b in near)) else []

    def above(b: Line) -> list[Line]:
        cands = []
        for a in flat:
            if a is b or xov(a, b) < 0.3:
                continue
            xa, xb = max(a.x0, b.x0), min(a.x1, b.x1)
            d = b.cy_at(xa, xb) - a.cy_at(xa, xb)
            if d > 0.4 * min(a.h, b.h):
                cands.append((d, a))
        if not cands:
            return []
        dmin = min(d for d, _ in cands)
        return [a for d, a in cands if d <= dmin + 0.6 * b.h]

    nxt: dict[int, Line] = {}
    has_prev: set[int] = set()
    for a in flat:
        bs = below(a)
        if len(bs) == 1 and len(above(bs[0])) == 1 and above(bs[0])[0] is a:
            nxt[id(a)] = bs[0]
            has_prev.add(id(bs[0]))
    chains = []
    for a in flat:
        if id(a) in has_prev:
            continue
        chain = [a]
        while id(chain[-1]) in nxt:
            chain.append(nxt[id(chain[-1])])
        chains.append(chain)
    chains += [[ln] for ln in lines if ln.vertical]
    return chains


def order_chains(chains: list[list[Line]]) -> list[list[Line]]:
    """B2 (revised): column blocks in reading order.

    A block comes before another when it is above it and they share a width, or when it is to
    its left and they share a height or the shorter one stands next to the other's lines.
    Whatever is left is taken from the top of the page down.
    """

    def box(c: list[Line]) -> tuple[float, float, float, float]:
        return (
            min(ln.x0 for ln in c),
            min(ln.y0 for ln in c),
            max(ln.x1 for ln in c),
            max(ln.y1 for ln in c),
        )

    boxes = [box(c) for c in chains]
    n = len(chains)

    def beside(i: int, j: int) -> bool:
        """The shorter block stands next to lines of the other (a column cut into pieces).

        A column that ML Kit cut into pieces gives short blocks; the share of the taller block
        they cover is small, but they stand next to its lines, not next to white.
        """
        hi, hj = boxes[i][3] - boxes[i][1], boxes[j][3] - boxes[j][1]
        short, tall = (i, j) if hi <= hj else (j, i)
        y0, y1 = boxes[short][1], boxes[short][3]
        covered = sum(max(0.0, min(y1, ln.y1) - max(y0, ln.y0)) for ln in chains[tall])
        return covered >= 0.5 * (y1 - y0)

    before: list[set[int]] = [set() for _ in range(n)]  # before[j] = blocks that must come first
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            a, b = boxes[i], boxes[j]
            xo = (min(a[2], b[2]) - max(a[0], b[0])) / max(1.0, min(a[2] - a[0], b[2] - b[0]))
            yo = (min(a[3], b[3]) - max(a[1], b[1])) / max(1.0, min(a[3] - a[1], b[3] - b[1]))
            yo_tall = (min(a[3], b[3]) - max(a[1], b[1])) / max(1.0, max(a[3] - a[1], b[3] - b[1]))
            if xo > 0.3 and yo < 0.5:
                # compare where they share a width (curved pages)
                la = min(chains[i], key=lambda ln: abs(ln.y1 - a[3]))
                lb = min(chains[j], key=lambda ln: abs(ln.y0 - b[1]))
                xa, xb = max(a[0], b[0]), min(a[2], b[2])
                if (a[1] + a[3]) / 2 < (b[1] + b[3]) / 2 and la.cy_at(xa, xb) <= lb.cy_at(
                    xa, xb
                ) + la.h:
                    before[j].add(i)
            elif (
                (yo_tall > 0.3 or beside(i, j)) and xo <= 0.3 and a[2] <= b[0] + 0.3 * (a[2] - a[0])
            ):
                before[j].add(i)
    done: list[int] = []
    left = set(range(n))
    while left:
        ready = [j for j in left if not (before[j] & left)] or list(left)
        j = min(ready, key=lambda k: (boxes[k][1], boxes[k][0]))
        done.append(j)
        left.remove(j)
    return [chains[j] for j in done]


# B3 ------------------------------------------------------------------------- furniture

POSTCODE = re.compile(r"\b[1-9]\d{3}\s?[A-Z]{2}\b")
CODE = re.compile(r"^[#A-Z0-9/ \-]{8,}$")
EDGE = "\"'()[]{}.,;:!?…*«»–—/\\<>‘’“”"


def core(tok: str) -> str:
    """A token without the punctuation around it."""
    return tok.strip(EDGE)


def _real(word: str) -> bool:
    from vuurtoren_nlp.scan_dutch import real  # the Dutch gate; imported late (it imports us)

    return real(word)


def mark_furniture(chains: list[list[Line]], width: int, height: int, body_h: float) -> None:
    """B3: running heads, page numbers, labels, address blocks, codes, sideways print, noise."""
    every = [ln for c in chains for ln in c]
    for ln in every:
        if ln.vertical:
            ln.furniture = "sideways"
    for c in chains:
        for ln in c:
            if ln.furniture:
                continue
            words = len(ln.words)
            # a short line in the top or bottom strip with a blank line between it and the text
            edge = ln.y0 >= 0.955 * height or ln.y1 <= 0.045 * height
            if edge and words <= 8:
                gaps = [
                    max(o.y0 - ln.y1, ln.y0 - o.y1)
                    for o in every
                    if o is not ln and not o.vertical and xov(ln, o) > 0.3
                ]
                if not gaps or min(gaps) >= 1.0 * min(ln.h, body_h):
                    ln.furniture = "head"
    for c in chains:
        live = [ln for ln in c if not ln.furniture]
        if not live:
            continue
        text = " ".join(ln.text for ln in live)
        nwords = sum(len(ln.words) for ln in live)
        y1 = max(ln.y1 for ln in live)
        kind = ""
        if any(POSTCODE.search(ln.text) for ln in live) and len(live) <= 5 and nwords <= 16:
            kind = "address"
        elif y1 <= 0.11 * height and nwords <= 6 and max(ln.cw for ln in live) < 2.0 * body_h / 2.4:
            kind = "label"
        elif nwords <= 3 and text.isupper() and sum(ch.isalpha() for ch in text) >= 6:
            kind = "logo"
        elif (
            nwords <= 3
            and statistics.mean(w.conf for ln in live for w in ln.words) < 0.5
            and not any(
                _real(core(w.text)) and len(core(w.text)) >= 3 for ln in live for w in ln.words
            )
        ):
            kind = "noise"
        if kind:
            for ln in live:
                ln.furniture = kind
        for ln in live:
            if (
                not ln.furniture
                and CODE.match(ln.text)
                and sum(ch.isdigit() for ch in ln.text) >= 3
                and ("#" in ln.text or len(ln.words) == 1)
            ):
                ln.furniture = "code"


# B4-B6 ---------------------------------------------------------------------- paragraphs

MARKER = re.compile(r"^(\d{1,2}|[A-H]|[•\-–*])[.)]?$")


@dataclass
class Para:
    """A paragraph, heading or list item: lines of one column block."""

    lines: list[Line]
    kind: Kind = "para"
    tokens: list[Token] = field(default_factory=list)
    """Set by the Dutch repairs (``scan_dutch.repair`` or ``tokens_of``)."""
    gap_above: float = 0.0
    chain: int = -1
    """Index of its column block in reading order."""
    mark: Mark | None = None
    """Set when the detector reads it as a caption, footnote or side text; it stays in the text."""

    @property
    def cw(self) -> float:
        ws = [w for ln in self.lines for w in ln.words]
        return sum(w.x1 - w.x0 for w in ws) / max(1, sum(len(w.text) for w in ws))

    @property
    def h(self) -> float:
        return statistics.median(ln.h for ln in self.lines)

    @property
    def nwords(self) -> int:
        return sum(len(ln.words) for ln in self.lines)


def split_paragraphs(
    chain: list[Line], body_cw: float = 0.0, role: Callable[[Line], Hashable] | None = None
) -> list[Para]:
    """B4, B6: paragraphs and list items inside one column block.

    With ``role`` a paragraph also ends where the role of the line changes (a detector region
    the lines belong to)."""
    lines = [ln for ln in chain if not ln.furniture]
    if not lines:
        return []
    left = (
        statistics.median(ln.x0 for ln in lines) if len(lines) >= 3 else min(ln.x0 for ln in lines)
    )
    pitches = []
    for a, b in zip(lines, lines[1:], strict=False):
        xa, xb = max(a.x0, b.x0), min(a.x1, b.x1)
        pitches.append(b.cy_at(xa, xb) - a.cy_at(xa, xb))
    # the usual distance between two lines: the low end of what is seen, so that a block of
    # a heading, a line and another heading does not take the white for the usual distance
    valid = sorted(
        d
        for d, (a, b) in zip(pitches, zip(lines, lines[1:], strict=False), strict=False)
        if d > 0.8 * min(a.h, b.h)
    )
    pitch = valid[int(0.1 * len(valid))] if valid else 0.0
    # list markers: at least two lines that open with 1/2/3, A/B or a bullet
    marks = [
        i for i, ln in enumerate(lines) if len(ln.words) >= 2 and MARKER.match(ln.words[0].text)
    ]
    is_list = len(marks) >= 2
    # a column of short lines (table column, signature, address): every line is an item
    shorts = sum(1 for ln in lines if len(ln.words) <= 3)
    display = body_cw and statistics.median(ln.cw for ln in lines) >= 1.3 * body_cw
    column = len(lines) >= 3 and shorts >= 0.7 * len(lines) and not display
    paras: list[Para] = [Para([lines[0]])]
    if (is_list and 0 in marks) or column:
        paras[-1].kind = "list"
    for i in range(1, len(lines)):
        a, b = lines[i - 1], lines[i]
        h = min(a.h, b.h)
        d = pitches[i - 1]
        gap = d > 1.55 * pitch and d > 1.3 * h if len(valid) >= 3 else d > 1.7 * h
        # a box of no width or height (a speck the engine read) has no size to compare
        size = (
            min(a.cw, b.cw, a.h, b.h) > 0
            and max(a.cw, b.cw) / min(a.cw, b.cw) > 1.3
            and max(a.h, b.h) / min(a.h, b.h) > 1.2
        )
        first = b.words[0].text
        opens = first[:1].isupper() or first[:1].isdigit() or first[:1] in "'\"‘“(•-–*"
        near = [ln.x1 for ln in lines[max(0, i - 3) : i + 3] if ln is not a]
        room = max(near) - a.x1  # what was left of the line above
        short = opens and room > (b.words[0].x1 - b.words[0].x0) + 0.8 * h
        nxt_x = lines[i + 1].x0 if i + 1 < len(lines) else left
        indent = (
            opens
            and b.x0 - left > 0.45 * h
            and b.x0 - left < 4 * h
            and abs(a.x0 - left) < 0.45 * h
            and nxt_x - left < 0.45 * h
        )
        marker = is_list and i in marks
        turn = role is not None and role(a) != role(b)
        if gap or size or short or indent or marker or column or turn:
            paras.append(Para([b], gap_above=max(0.0, d - pitch) if gap else 0.0))
            if marker or (column and not size and not gap):
                paras[-1].kind = "list"
        else:
            paras[-1].lines.append(b)
    return paras


def classify(paras: list[Para], body_cw: float, body_h: float, height: int) -> None:
    """B5: title and headings from the size of the type and the white around a short line."""
    for i, p in enumerate(paras):
        if p.kind == "list":
            continue
        first = p.lines[0].words[0].text
        last = p.lines[-1].words[-1].text
        if not (first[:1].isalnum() or first[:1] in "'\"‘“") or p.nwords > 16 or len(p.lines) > 4:
            continue
        big = p.cw >= 1.3 * body_cw and p.h >= 1.15 * body_h
        nxt = paras[i + 1] if i + 1 < len(paras) else None
        if big and (p.nwords >= 2 or len(first) >= 6):
            p.kind = "heading"
            continue
        if nxt is None or len(p.lines) > 2 or p.nwords > 14 or last[-1:] in ".,;":
            continue
        if not first[:1].isupper() and not first[:1].isdigit():
            continue
        follows = nxt.kind == "list" or len(nxt.lines) >= 2 or nxt.nwords >= 12
        aligned = abs(p.lines[0].x0 - nxt.lines[0].x0) < 3 * body_h
        start = i == 0 or paras[i - 1].chain != p.chain
        white = p.gap_above > 0.5 * body_h or start
        gap_below = nxt.gap_above if nxt.chain == p.chain else body_h
        if follows and aligned and white and (start or p.gap_above >= 0.9 * gap_below):
            p.kind = "heading"
    heads = [p for p in paras if p.kind == "heading" and p.lines[0].y0 < 0.6 * height]
    if heads:
        top = max(heads, key=lambda p: p.cw)
        if top.cw >= 1.6 * body_cw:
            top.kind = "title"


@dataclass
class PageLayout:
    """One page laid out: paragraphs in reading order (furniture left out) and the blocks."""

    n: int
    width: int
    height: int
    paras: list[Para]
    chains: list[list[Line]]


def layout_page(page: ScanPage) -> PageLayout:
    """B1-B6 on one page: lines, body size, column blocks, furniture, paragraphs, kinds.

    With the detector's regions, a line is labeled by the region that holds most of its
    letters. In a page-edge region (``layout_detect.DROP``) it is furniture of that kind
    (:func:`edge_reason`); in a title or heading region (``HEADING``) it is text whatever the
    rules said, and its paragraph is the title or a heading; in a caption, footnote or side
    text region (``MARK``) it gets the mark. Each of these regions is a paragraph of its own.
    Inside any region the detector decides heading or paragraph: a paragraph the rules call a
    title or heading in a region of another class is a paragraph. Outside every region the
    rules decide as without the detector.
    """
    from vuurtoren_nlp.layout_detect import DROP, HEADING, MARK  # it imports this module, late

    labels = [r.label for r in page.regions]

    def label(ln: Line) -> str | None:
        r = ln.region
        return labels[r] if r is not None and r < len(labels) else None

    def role(ln: Line) -> Hashable:
        name = label(ln)
        return (name, ln.region) if name in HEADING or name in MARK else None

    def detector(chains: list[list[Line]]) -> None:
        for ln in (ln for c in chains for ln in c):
            name = label(ln)
            if name in DROP:
                ln.furniture = edge_reason(name)
            elif name in HEADING and not ln.vertical:
                ln.furniture = ""

    lines = build_lines(words_of(page))
    flat = [ln for ln in lines if not ln.vertical]
    if not flat:
        chains = [[ln] for ln in lines]
        mark_furniture(chains, page.width, page.height, 0.0)
        detector(chains)
        return PageLayout(page.n, page.width, page.height, [], chains)
    weights = [(ln.h, len(ln.words)) for ln in flat]
    body_h = statistics.median([h for h, k in weights for _ in range(k)])
    body_cw = statistics.median([ln.cw for ln in flat for _ in range(len(ln.words))])
    chains = order_chains(chain_lines(lines))
    mark_furniture(chains, page.width, page.height, body_h)
    detector(chains)
    paras: list[Para] = []
    for ci, chain in enumerate(chains):
        text = [ln.x1 for ln in chain if not ln.furniture]
        for ln in chain:
            ln.right = max(text, default=ln.x1)
        for p in split_paragraphs(chain, body_cw, role if labels else None):
            p.chain = ci
            paras.append(p)
    classify(paras, body_cw, body_h, page.height)
    for p in paras:
        name = label(p.lines[0])
        if name in HEADING:
            p.kind = cast(Kind, HEADING[name])
        elif name is not None and p.kind in ("title", "heading"):
            p.kind = "para"
        if name in MARK:
            p.mark = cast(Mark, MARK[name])
    return PageLayout(page.n, page.width, page.height, paras, chains)
