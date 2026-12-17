"""Reading a scanned page: one interface, the engine behind it, the words in ML Kit's blocks.

The server reads a scan's photo only through :class:`PageReader` (``reader().read_page(photo,
layout_hint)``), so the engine can change without touching the rest. The engine is PP-OCRv5
mobile detection with the Latin recognition model, run by RapidOCR on ONNX Runtime
(``.plan/notes/mlkit/compare-3.md``, "Engine choice" in ``design.md``); its model files are in
``scan_models``.

The photo is read as the phone sends it. It is **not** straightened (``straighten_page``):
Google's scanner has already cropped and flattened the page, and straightening would move the
words away from ML Kit's boxes.

The layout hint is ML Kit's reading of the same page on the phone. Only its blocks are used,
never its letters: the engine reads lines well but cannot tell two columns apart, and ML Kit's
blocks can (compare-3: reading order WER 42.7% for the engine alone on the held-out pages). Each
line the engine read keeps its own words; a word takes the ML Kit block of the hint word that
covers most of its box, a line is split where its words change block (a line read across a
column gutter), and a line ML Kit did not read at all takes the block whose box holds it, else a
block of its own. Lines ML Kit read and the engine did not are left out.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Callable, Sequence
from typing import Any, Protocol

from PIL import Image, ImageOps

from vuurtoren_nlp import rapid, scan_models
from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.scan_dutch import Thresholds

MATCH = 0.3
"""A word sits in a hint word when that word's box covers at least this share of its own."""
IN_BLOCK = 0.5
"""A line ML Kit did not read joins a hint block that covers at least this share of its box."""

RAPID = Thresholds(repair=0.60, low=0.55, number=0.75)
"""The engine's repair and flag thresholds, measured on the derivation pages of the reference set
(pages 1, 2, 4, 6, 8, 9, read through this engine in ML Kit's blocks), with cuts 0.30 to 0.95 in
steps of 0.05. ``low``: the highest cut below which at most 1% of the right words lie (0.9% of
1,263 below 0.55). ``number``: the same over the 80 right words with a digit (none below 0.75,
1.2% below 0.80). ``repair``: the lowest cut at which at least 95% of the repairs at or above it
give a word of the reference (11 of 11 from 0.60; 11 of 12 below). A right word is a token in the
page's reference. ``tests/test_scan_regression.py`` measures them again."""

MODELS_HINT = (
    "The models that read scanned pages are not on the server. Fetch them with "
    "`python scripts/fetch_scan_models.py` (from server/nlp) or use the standard vuurtoren-nlp "
    "Docker image."
)

MAX_THREADS = 4
"""ONNX Runtime threads of the scan engine unless ``$VUURTOREN_OCR_THREADS`` sets them: a page
leaves the other CPUs to the rest of the server."""

_shared: Any = None
_build_lock = threading.Lock()
_run_lock = threading.Lock()
"""One engine for the server, reading one page at a time: pages that come in together wait."""


class PageReader(Protocol):
    name: str
    thresholds: Thresholds

    def available(self) -> bool: ...

    def missing(self) -> str:
        """What to install when :meth:`available` is false."""
        ...

    def read_page(self, photo: Image.Image, layout_hint: ScanPage | None) -> list[ScanWord]: ...


def _threads() -> int:
    env = os.environ.get("VUURTOREN_OCR_THREADS")
    if env and env.isdigit() and int(env) > 0:
        return int(env)
    return min(MAX_THREADS, os.cpu_count() or 2)


def _build_engine(n_threads: int) -> Any:
    """A RapidOCR instance with the scan models and ``n_threads`` ONNX Runtime threads."""
    from rapidocr import LangDet, LangRec, ModelType, OCRVersion, RapidOCR

    d = scan_models.model_dir()
    return RapidOCR(
        params={
            "Global.log_level": "warning",
            "Global.return_word_box": True,
            "Global.max_side_len": rapid.MAX_SIDE,
            "Det.ocr_version": OCRVersion.PPOCRV5,
            "Det.model_type": ModelType.MOBILE,
            "Det.lang_type": LangDet.CH,
            "Det.model_path": str(d / scan_models.DET),
            "Rec.ocr_version": OCRVersion.PPOCRV5,
            "Rec.model_type": ModelType.MOBILE,
            "Rec.lang_type": LangRec.LATIN,
            "Rec.model_path": str(d / scan_models.REC),
            "EngineConfig.onnxruntime.intra_op_num_threads": n_threads,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        }
    )


def _engine() -> Any:
    """The server's one scan engine, built on first use."""
    global _shared
    if _shared is None:
        with _build_lock:
            if _shared is None:
                _shared = _build_engine(_threads())
    return _shared


def _engine_lines(img: Image.Image) -> list[rapid.Line]:
    """The engine's text lines on the page, in photo pixels."""
    import numpy as np

    # RapidOCR expects OpenCV's BGR channel order for arrays.
    arr = np.asarray(img)[:, :, ::-1].copy()
    with _run_lock:
        result = _engine()(arr)
    return rapid.lines_of(result, "nl")


def _clip(v: float) -> float:
    return min(1.0, max(0.0, v))


def _word(w: rapid.Word, width: int, height: int, block: int, line: int) -> ScanWord:
    x0, x1 = _clip(w.x0 / width), _clip(w.x1 / width)
    y0, y1 = _clip(w.y0 / height), _clip(w.y1 / height)
    return ScanWord(
        text=w.text[:100],
        conf=_clip(w.score),
        x=x0,
        y=y0,
        w=x1 - x0,
        h=y1 - y0,
        block=block,
        line=line,
    )


def _overlap(a: ScanWord, b: ScanWord | tuple[float, float, float, float]) -> float:
    bx0, by0, bx1, by1 = b if isinstance(b, tuple) else (b.x, b.y, b.x + b.w, b.y + b.h)
    ix = min(a.x + a.w, bx1) - max(a.x, bx0)
    iy = min(a.y + a.h, by1) - max(a.y, by0)
    return ix * iy if ix > 0 and iy > 0 else 0.0


GRID = (20, 100)
"""Columns and rows of the grid that indexes the hint's words by place on the page."""


def _cells(x0: float, y0: float, x1: float, y1: float) -> list[tuple[int, int]]:
    cols, rows = GRID

    def cell(v: float, n: int) -> int:
        return min(n - 1, int(_clip(v) * n))

    return [
        (c, r)
        for c in range(cell(x0, cols), cell(x1, cols) + 1)
        for r in range(cell(y0, rows), cell(y1, rows) + 1)
    ]


def _hint_index(hw: Sequence[ScanWord]) -> Callable[[ScanWord], list[ScanWord]]:
    """The hint words that may overlap a word, in hint order: those in the grid cells it touches."""
    grid: dict[tuple[int, int], list[int]] = {}
    for i, h in enumerate(hw):
        for cell in _cells(h.x, h.y, h.x + h.w, h.y + h.h):
            grid.setdefault(cell, []).append(i)

    def near(w: ScanWord) -> list[ScanWord]:
        found = {i for cell in _cells(w.x, w.y, w.x + w.w, w.y + w.h) for i in grid.get(cell, ())}
        return [hw[i] for i in sorted(found)]

    return near


def place_words(words: Sequence[ScanWord], hint: ScanPage | None) -> list[ScanWord]:
    """The engine's words (grouped in lines by their ``block`` and ``line``) in the hint's blocks.

    See the module docstring. Line numbers are new, above the hint's; a block of a line no hint
    block holds is numbered after the hint's blocks. Without a hint (or with an empty one) the
    words keep the engine's own blocks and lines. Order: by block, line and x.
    """
    if hint is None or not hint.words:
        return sorted(words, key=lambda w: (w.block, w.line, w.x))
    hw = hint.words
    boxes: dict[int, tuple[float, float, float, float]] = {}
    for h in hw:
        b = boxes.get(h.block)
        box = (h.x, h.y, h.x + h.w, h.y + h.h)
        boxes[h.block] = (
            box
            if b is None
            else (min(b[0], box[0]), min(b[1], box[1]), max(b[2], box[2]), max(b[3], box[3]))
        )
    near = _hint_index(hw)
    next_block = max(h.block for h in hw)
    next_line = max(h.line for h in hw)
    lines: dict[tuple[int, int], list[ScanWord]] = {}
    for w in words:
        lines.setdefault((w.block, w.line), []).append(w)
    out: list[ScanWord] = []
    for ws in lines.values():
        ws = sorted(ws, key=lambda w: w.x)
        got: list[int | None] = []
        for w in ws:
            area = max(w.w * w.h, 1e-12)
            cover = [(_overlap(w, h), h) for h in near(w)]
            ov, best = max(cover, key=lambda c: c[0], default=(0.0, None))
            got.append(best.block if best is not None and ov >= MATCH * area else None)
        known = [i for i, g in enumerate(got) if g is not None]
        if known:
            blocks = [
                g if g is not None else got[min(known, key=lambda j: abs(j - i))]
                for i, g in enumerate(got)
            ]
        else:
            x0, y0 = min(w.x for w in ws), min(w.y for w in ws)
            x1, y1 = max(w.x + w.w for w in ws), max(w.y + w.h for w in ws)
            area = max((x1 - x0) * (y1 - y0), 1e-12)
            probe = ScanWord(text="-", x=x0, y=y0, w=x1 - x0, h=y1 - y0, block=0, line=0)
            cover = {b: _overlap(probe, box) / area for b, box in boxes.items()}
            b = max(cover, key=lambda k: cover[k])
            if cover[b] < IN_BLOCK:
                next_block += 1
                b = next_block
            blocks = [b] * len(ws)
        run = None
        for w, b in zip(ws, blocks, strict=True):
            if b != run:
                next_line += 1
                run = b
            out.append(w.model_copy(update={"block": b, "line": next_line}))
    return sorted(out, key=lambda w: (w.block, w.line, w.x))


class RapidReader:
    """PP-OCRv5 mobile (detection, Latin recognition) through RapidOCR."""

    name = "rapidocr-ppocrv5-mobile-latin"

    @property
    def thresholds(self) -> Thresholds:
        return RAPID

    def available(self) -> bool:
        return rapid.available() and scan_models.present()

    def missing(self) -> str:
        if not rapid.available():
            from vuurtoren_nlp.ocr import INSTALL_HINT

            return INSTALL_HINT
        return MODELS_HINT

    def read_page(self, photo: Image.Image, layout_hint: ScanPage | None) -> list[ScanWord]:
        img = ImageOps.exif_transpose(photo).convert("RGB")
        width, height = img.size
        words = [
            _word(w, width, height, i, i)
            for i, ln in enumerate(_engine_lines(img))
            for w in ln.words
            if w.text.strip()
        ]
        return place_words(words, layout_hint)


def reader() -> PageReader:
    """The engine in use. Nothing else names it."""
    return RapidReader()
