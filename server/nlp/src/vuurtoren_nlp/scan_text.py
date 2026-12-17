"""Text, cleanup and review flags from the words ML Kit read on the phone (``POST /ocr/text``).

The Android app scans pages with Google's document scanner and reads them on the phone with ML
Kit Text Recognition. It sends each page's words with their boxes (fractions of the page), block
and line numbers and ML Kit's 0-1 confidence. Here the page text is rebuilt from the lines, the
pages go through the same cleanup as RapidOCR's (:func:`vuurtoren_nlp.cleanup.clean_pages`), and
the review flags come from :func:`vuurtoren_nlp.ocr_review.find_flags` with the confidences mapped
onto its 0-100 scale (x100). No image is read here: the photos stay on the phone, so this module
needs no OCR engine.
"""

from __future__ import annotations

from collections.abc import Sequence

from vuurtoren_nlp.cleanup import clean_pages
from vuurtoren_nlp.models import ScanPage
from vuurtoren_nlp.ocr_review import OcrWord, find_flags

MLKIT_LOW_CONF: float = 70.0
"""ML Kit confidence (0-100 scale) below which a known word is still flagged ``low``.
Provisional: the same value as RapidOCR's ``LOW_CONF`` until it is measured on phone scans."""


def scan_words(page: ScanPage) -> list[OcrWord]:
    """The page's words as :class:`OcrWord`, in the order the phone sent them.

    ML Kit's 0-1 confidence becomes 0-100. A word with no confidence gets 100, so it is never
    flagged ``low`` and shows ``conf 1.0`` in the check screen; with the bundled model this
    happens only when the phone dropped a NaN or out-of-range value.
    """
    return [
        OcrWord(
            text=w.text,
            conf=100.0 if w.conf is None else w.conf * 100,
            page=page.n,
            x=w.x,
            y=w.y,
            w=w.w,
            h=w.h,
            line=(w.block, 0, w.line),
        )
        for w in page.words
    ]


def page_text(words: Sequence[OcrWord]) -> str:
    """Words of one line joined by spaces, lines by a newline, blocks by a blank line."""
    out: list[str] = []
    prev: tuple[int, int, int] | None = None
    for w in words:
        if prev is None:
            pass
        elif w.line == prev:
            out.append(" ")
        elif w.line[0] != prev[0]:
            out.append("\n\n")
        else:
            out.append("\n")
        out.append(w.text)
        prev = w.line
    return "".join(out)


def _mean(confs: Sequence[float | None]) -> float:
    known = [c for c in confs if c is not None]
    return round(sum(known) / len(known), 3) if known else 0.0


def run_text_ocr(pages: Sequence[ScanPage], lang: str, review: bool) -> dict[str, object]:
    """The ``OcrResult`` of ``/ocr`` for pages read on the phone.

    ``confidence`` is the mean of the known word confidences (0..1). With ``review`` each review
    page has an empty ``image``: the photo stays on the phone, which shows its own.
    """
    ordered = sorted(pages, key=lambda p: p.n)
    words: list[OcrWord] = []
    texts: list[str] = []
    for p in ordered:
        ws = scan_words(p)
        words += ws
        texts.append(page_text(ws))
    text = clean_pages(texts)
    out: dict[str, object] = {
        "text": text,
        "confidence": _mean([w.conf for p in ordered for w in p.words]),
        "pages": len(ordered),
    }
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
            "flags": find_flags(text, words, lang, low_conf=MLKIT_LOW_CONF),
        }
    return out
