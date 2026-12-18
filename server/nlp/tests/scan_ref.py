"""The nine reference pages of compare-2 and their scoring (port of ``c2lib.py`` and ``score.py``).

The pages stay outside git (copyrighted pages, a private address): ``VUURTOREN_SCAN_REF`` is the
path of ``.plan/notes/mlkit/compare-2-data/``. Tests that need them are skipped without it or
without the Kaikki dictionary (``VUURTOREN_DICT_PATH``).

Scores: "found" is the share of reference words in the output anywhere, "right" the share of
output words that are in the reference, "WER" the word edit distance in reading order.
"""

from __future__ import annotations

import io
import json
import os
import re
from collections import Counter
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from vuurtoren_nlp.lexicon import get_lexicon
from vuurtoren_nlp.models import ScanPage
from vuurtoren_nlp.scan_dutch import Thresholds

_env = os.environ.get("VUURTOREN_SCAN_REF")
ROOT: Path | None = Path(_env) if _env and Path(_env).is_dir() else None
needs_ref = pytest.mark.skipif(
    ROOT is None or not get_lexicon().available,
    reason="regression pages or dictionary not here",
)

DERIVE = (1, 2, 4, 6, 8, 9)
HELD = (3, 5, 7)
MLKIT = Thresholds(repair=0.50, low=0.40, number=0.50)
"""The prototype's values, for the port check only."""

PUNCT = "'\"‘’“”.,:;!?()[]«»…-–—*·€"
WILD = "⁇"  # a reference word the photo does not show; matches anything


def _root() -> Path:
    assert ROOT is not None
    return ROOT


def _scan() -> Path:
    return next((_root() / "raw" / "scans").iterdir())


def mlkit_page(n: int) -> ScanPage:
    """Page ``n`` as ML Kit read it on the phone (the ``ScanPage`` the app sends)."""
    return ScanPage.model_validate_json((_scan() / f"page-{n}.json").read_text())


def photo(n: int) -> Image.Image:
    """The page photo as the phone sends it: long side 2000, JPEG quality 90."""
    img = Image.open(_scan() / f"page-{n}.jpg").convert("RGB")
    scale = 2000 / max(img.size)
    if scale < 1:
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90)
    buf.seek(0)
    return Image.open(buf)


def prototype(n: int) -> dict[str, Any]:
    """The prototype's output for page ``n`` (``out/page-N.full.json``, revised B2 rule)."""
    return json.loads((_root() / "out" / f"page-{n}.full.json").read_text())


def ref_blocks(n: int) -> list[dict[str, str]]:
    """The reference as blocks: kind is title, heading, list, para or furniture."""
    out = []
    for raw in (_root() / "ref" / f"page-{n}.md").read_text().split("\n"):
        line = raw.strip()
        if not line:
            continue
        m = re.match(r"\[furniture: ([^\]]+)\]\s*(.*)", line)
        if m:
            if not m.group(2).startswith("("):
                out.append({"kind": "furniture", "sub": m.group(1), "text": m.group(2)})
        elif line.startswith("# "):
            out.append({"kind": "title", "text": line[2:]})
        elif re.match(r"#{2,4} ", line):
            out.append({"kind": "heading", "text": line.split(" ", 1)[1]})
        elif line.startswith("- "):
            out.append({"kind": "list", "text": line[2:]})
        else:
            out.append({"kind": "para", "text": line})
    return out


def toks(s: str) -> list[str]:
    """Scoring tokens: split on spaces, lowercase, punctuation stripped from the ends."""
    out = []
    for t in s.split():
        if t.startswith("{?"):
            out.append(WILD)
            continue
        t = t.strip(PUNCT).lower()
        if t and re.search(r"\w", t):
            out.append(t)
    return out


def ref_body(n: int) -> list[str]:
    return [t for b in ref_blocks(n) if b["kind"] != "furniture" for t in toks(b["text"])]


def ref_all(n: int) -> list[str]:
    return [t for b in ref_blocks(n) for t in toks(b["text"])]


def wer(ref: list[str], hyp: list[str]) -> tuple[int, int]:
    """Word edit distance to the reference and the number of scored reference words.

    A wildcard reference word costs nothing whether it is matched, replaced or missing.
    """
    prev = list(range(len(hyp) + 1))
    for r in ref:
        wild = r == WILD
        cur = [prev[0] + (0 if wild else 1)] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(
                prev[j] + (0 if wild else 1),
                cur[j - 1] + 1,
                prev[j - 1] + (0 if wild or r == h else 1),
            )
        prev = cur
    return prev[-1], sum(1 for r in ref if r != WILD)


def bag(ref: list[str], hyp: list[str]) -> tuple[int, int, int]:
    """(reference words found anywhere, scored reference words, output words)."""
    r = Counter(t for t in ref if t != WILD)
    common = sum((r & Counter(hyp)).values())
    return common, sum(r.values()), len(hyp)


def f1(a: list[str], b: list[str]) -> float:
    a = [t for t in a if t != WILD]
    common = sum((Counter(a) & Counter(b)).values())
    return 2 * common / (len(a) + len(b)) if a and b else 0.0


def block_match(n: int, blocks: list[dict[str, str]]) -> dict[str, list[int]]:
    """Per kind: reference blocks with a block of their own in the output (token F1 >= 0.8)."""
    out: dict[str, list[int]] = {}
    hyp = [toks(b["text"]) for b in blocks]
    for rb in ref_blocks(n):
        if rb["kind"] == "furniture":
            continue
        rt = toks(rb["text"])
        if not rt:
            continue
        kind = (
            "paragraph"
            if rb["kind"] == "para"
            else "list item"
            if rb["kind"] == "list"
            else "heading"
        )
        hit = max((f1(rt, h) for h in hyp), default=0.0) >= 0.8
        out.setdefault(kind, [0, 0])
        out[kind][0] += int(hit)
        out[kind][1] += 1
    return out


def heading_tokens(n: int, blocks: list[dict[str, str]]) -> tuple[int, int, int, int | None]:
    """(heading words marked right, heading words in the reference, words marked, title hit)."""
    heads = ("title", "heading")
    ref = Counter(t for b in ref_blocks(n) if b["kind"] in heads for t in toks(b["text"]))
    hyp = Counter(t for b in blocks if b["kind"] in heads for t in toks(b["text"]))
    common = sum((ref & hyp).values())
    rt = [t for b in ref_blocks(n) if b["kind"] == "title" for t in toks(b["text"])]
    ht = [t for b in blocks if b["kind"] == "title" for t in toks(b["text"])]
    title = None
    if rt or ht:
        title = int(bool(rt) and bool(ht) and f1(rt, ht) >= 0.6)
    return common, sum(ref.values()), sum(hyp.values()), title


def furniture_left(n: int, hyp: list[str]) -> tuple[int, int]:
    """Furniture words of the reference that are still in the text, and how many there are."""
    body = Counter(t for t in ref_body(n) if t != WILD)
    extra = Counter(hyp) - body
    furn = Counter(t for b in ref_blocks(n) if b["kind"] == "furniture" for t in toks(b["text"]))
    return sum((extra & furn).values()), sum(furn.values())


def row(n: int, blocks: list[dict[str, str]], flags: list[str]) -> dict[str, Any]:
    """The scores of one page's output blocks and flagged words."""
    hyp = [t for b in blocks for t in toks(b["text"])]
    ref = ref_body(n)
    dist, nref = wer(ref, hyp)
    found, _, nhyp = bag(ref, hyp)
    vocab = set(ref_all(n)) - {WILD}
    wrong = [t for t in hyp if t not in vocab]
    fl_tok = [toks(w)[0] if toks(w) else "" for w in flags]
    h_ok, h_ref, h_hyp, title = heading_tokens(n, blocks)
    f_left, f_all = furniture_left(n, hyp)
    return {
        "page": n, "ref": nref, "hyp": nhyp, "wer_edits": dist, "found": found,
        "wrong": len(wrong), "flags": len(flags),
        "flags_on_wrong": sum(1 for t in fl_tok if t not in vocab),
        "wrong_unflagged": sum((Counter(wrong) - Counter(fl_tok)).values()),
        "h_ok": h_ok, "h_ref": h_ref, "h_hyp": h_hyp, "title": title,
        "furn_left": f_left, "furn_all": f_all, "blocks": block_match(n, blocks),
    }  # fmt: skip


SUMMED = ("ref", "hyp", "wer_edits", "found", "wrong", "flags", "flags_on_wrong",
          "wrong_unflagged", "h_ok", "h_ref", "h_hyp", "furn_left", "furn_all")  # fmt: skip


def total(rows: list[dict[str, Any]]) -> dict[str, Any]:
    t: dict[str, Any] = {k: sum(r[k] for r in rows) for k in SUMMED}
    titles = [r["title"] for r in rows if r["title"] is not None]
    t["title"] = f"{sum(titles)}/{len(titles)}"
    bm: dict[str, list[int]] = {}
    for r in rows:
        for k, v in r["blocks"].items():
            bm.setdefault(k, [0, 0])
            bm[k][0] += v[0]
            bm[k][1] += v[1]
    t["blocks"] = bm
    return t


def pct(a: int, b: int) -> str:
    return f"{100 * a / b:.1f}%" if b else "-"


HEAD = (
    "| | found | right | WER | title | heading words found / marked right | headings | "
    "paragraphs | list items | furniture left | flags | wrong | wrong, not flagged |\n"
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|"
)


def table(label: str, t: dict[str, Any]) -> str:
    """One markdown row of ``HEAD``."""
    bm = t["blocks"]
    kinds = " | ".join(
        f"{bm[k][0]}/{bm[k][1]}" if k in bm else "-" for k in ("heading", "paragraph", "list item")
    )
    marked = pct(t["h_ok"], t["h_hyp"]) if t["h_hyp"] else "-"
    return (
        f"| {label} | {pct(t['found'], t['ref'])} | {pct(t['hyp'] - t['wrong'], t['hyp'])} | "
        f"{pct(t['wer_edits'], t['ref'])} | {t['title']} | {pct(t['h_ok'], t['h_ref'])} / "
        f"{marked} | {kinds} | {t['furn_left']}/{t['furn_all']} | {t['flags']} | {t['wrong']} | "
        f"{t['wrong_unflagged']} |"
    )


# ------------------------------------------------------------------ the combined route (2b)


def _reader_ready() -> bool:
    from vuurtoren_nlp.scan_read import reader

    return reader().available()


needs_engine = pytest.mark.skipif(
    ROOT is None or not _reader_ready(), reason="regression pages or scan engine not here"
)

_read: dict[int, tuple[list[Any], float]] = {}


def engine_words(n: int) -> tuple[list[Any], float]:
    """The engine's own reading of page ``n`` (no hint) and its seconds, once per session."""
    import time

    from vuurtoren_nlp.scan_read import reader

    if n not in _read:
        start = time.perf_counter()
        words = reader().read_page(photo(n), None)
        _read[n] = (words, time.perf_counter() - start)
    return _read[n]


_regions: dict[int, tuple[list[Any], list[Any], str | None]] = {}


def detector_regions(n: int) -> tuple[list[Any], list[Any], str | None]:
    """The layout detector's regions on page ``n`` as ``/ocr/page`` finds them (none when the
    detector is not here), once per session."""
    from PIL import ImageOps

    from vuurtoren_nlp.scan_read import _detect

    if n not in _regions:
        _regions[n] = _detect(ImageOps.exif_transpose(photo(n)).convert("RGB"))
    return _regions[n]


def combined_page(n: int, hint: bool = True) -> ScanPage:
    """Page ``n`` as ``/ocr/page`` answers it: the engine's letters in ML Kit's blocks, at the
    hint's size, with the detector's regions when it is here. ``hint=False``: without ML Kit's
    blocks (the engine's own lines, or the detector's regions)."""
    from vuurtoren_nlp.scan_read import place_in_regions

    m = mlkit_page(n)
    found, regions, layout = detector_regions(n)
    words = place_in_regions(engine_words(n)[0], found, m if hint else None)
    return ScanPage(
        n=n, width=m.width, height=m.height, words=words, regions=regions, layout=layout
    )


CUTS = tuple(round(0.30 + 0.05 * i, 2) for i in range(14))
"""0.30, 0.35, ..., 0.95."""


def vocab(n: int) -> set[str]:
    return set(ref_all(n)) - {WILD}
