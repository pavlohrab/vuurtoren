"""Reading order, furniture, paragraphs and headings of a scanned page, from the word boxes.

Port of the compare-2 prototype (``.plan/notes/mlkit/compare-2-data/rules.py``) with its
constants and rule order unchanged; the evidence for each rule is in
``.plan/notes/mlkit/ocr-rules.md``. Rule names B1-B8 are that file's. Every size is measured in
line heights (``h``) or character widths (``cw``), so the rules do not depend on the photo's
resolution. Boxes are in pixels: the phone's page fractions times the page size.
"""

from __future__ import annotations

import re
import statistics
from dataclasses import dataclass

from vuurtoren_nlp.models import ScanPage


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
    """Empty for text, else ``head``, ``sideways``, ``address``, ``code``, ``label``, ``logo``
    or ``noise``."""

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
                        # the same print read twice ("eind:" in two pieces): keep one
                        dup = [
                            k
                            for k in keep
                            if min(k.x1, w.x1) - max(k.x0, w.x0)
                            > 0.5 * min(k.x1 - k.x0, w.x1 - w.x0)
                        ]
                        if dup and gap < 0:
                            if w.conf > dup[0].conf:
                                keep[keep.index(dup[0])] = w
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
        near = [b for d, b in cands if d < dmin + 0.6 * a.h]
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
        return [a for d, a in cands if d < dmin + 0.6 * b.h]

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
