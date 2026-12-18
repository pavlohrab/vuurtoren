"""OCR of photos and scanned pages: page clean-up, then RapidOCR.

Every page first goes through :func:`vuurtoren_nlp.straighten.straighten_page` (page found in a
photo and flattened, deskewed, dewarped; flat scans pass unchanged). Then RapidOCR
(:mod:`vuurtoren_nlp.rapid`, PaddleOCR models on ONNX Runtime) reads it. Its rows have the shape
of an ``image_to_data`` table (one row per word with its block, paragraph, line, box and
confidence), from which the text, layout blocks, word boxes and review flags are built.

When the scan engine is here (:func:`vuurtoren_nlp.scan_read.reader`), ``/ocr`` reads its pages
the way the app's scans are read instead: each image, and each PDF page without a usable text
layer, is straightened (:func:`vuurtoren_nlp.scan_read.page_image`) and read through
:func:`vuurtoren_nlp.scan_read.read_photo` with no layout hint, then
:func:`vuurtoren_nlp.scan_pages.run_scan_pages` for the title, headings and paragraphs.

OCR reads Dutch only. An *engine code* names the engine and language of a request
(``rapidocr-nl``); course import keys its page cache by it.
"""

from __future__ import annotations

import io
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError

from vuurtoren_nlp import rapid
from vuurtoren_nlp.cleanup import clean_pages
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.ocr_review import (
    MAX_FLAGS,
    PREVIEW_LONG_SIDE,
    OcrWord,
    data_url,
    find_flags,
    page_words,
    preview_webp,
)
from vuurtoren_nlp.pdf import is_pdf, iter_pdf_pages, layer_text
from vuurtoren_nlp.straighten import straighten_page

OCR_LANGS = ("nl",)
"""Languages ``/ocr`` and ``/course/ocr`` read."""
MAX_PIXELS = 120_000_000
MAX_FRAMES = 60
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

INSTALL_HINT = (
    "Text recognition (RapidOCR) is not installed on the server. Install it with "
    "`pip install 'vuurtoren-nlp[ocr]'` or use the standard vuurtoren-nlp Docker image (the "
    "`-slim` variant has no OCR)."
)
RAPID_PREFIX = "rapidocr-"


def ocr_engine_name() -> str | None:
    """``rapidocr`` when RapidOCR is installed, else None. Cheap: nothing is loaded."""
    return "rapidocr" if rapid.available() else None


def ensure_engine(lang: str) -> str:
    """The engine code for ``lang`` (see the module docstring).

    Raises:
        ServiceError: 503 with install guidance when RapidOCR is not installed.
    """
    if not rapid.available():
        raise ServiceError(503, INSTALL_HINT)
    return RAPID_PREFIX + lang


def lang_of_code(code: str) -> str:
    """The language of an engine code (``rapidocr-nl`` -> ``nl``)."""
    return code.removeprefix(RAPID_PREFIX)


def words_to_text(data: dict[str, list[Any]]) -> tuple[str, list[float]]:
    """Rebuild text from ``image_to_data``-shaped rows (pure; easy to test).

    Lines are grouped by (block, paragraph, line); blocks/paragraphs are separated by blank
    lines, which keeps columns in reading order. Returns ``(text, word_confidences)`` with
    confidences on a 0-100 scale (negative = non-word rows, skipped).
    """
    paragraphs: dict[tuple[int, int], dict[int, list[str]]] = {}
    confs: list[float] = []
    for i, word in enumerate(data["text"]):
        word = str(word).strip()
        conf = float(data["conf"][i])
        if not word or conf < 0:
            continue
        confs.append(conf)
        key = (int(data["block_num"][i]), int(data["par_num"][i]))
        paragraphs.setdefault(key, {}).setdefault(int(data["line_num"][i]), []).append(word)
    blocks = [
        "\n".join(" ".join(words) for _, words in sorted(lines.items()))
        for _, lines in sorted(paragraphs.items())
    ]
    return "\n\n".join(blocks), confs


@dataclass
class PageRows:
    """One recognised page: ``image_to_data``-shaped rows, the size their pixel boxes refer to, and
    the cleaned page image (what review previews show, so the boxes line up)."""

    data: dict[str, list[Any]]
    width: int
    height: int
    image: Image.Image


def recognize(img: Image.Image, code: str, clean: bool = True) -> PageRows:
    """Clean up one page (unless ``clean`` is false) and read it with RapidOCR."""
    img = ImageOps.exif_transpose(img) or img
    if clean:
        img = straighten_page(img).image
    return PageRows(rapid.recognize(img, lang_of_code(code)), img.width, img.height, img)


def ocr_image(img: Image.Image, code: str) -> tuple[str, list[float]]:
    """OCR one image; returns (page text, word confidences)."""
    return words_to_text(recognize(img, code).data)


def ocr_image_data(
    img: Image.Image, code: str
) -> tuple[list[dict[str, object]], list[float], list[OcrWord], Image.Image]:
    """OCR one image into layout blocks (text + normalised bounding box), word confidences,
    the words with their boxes (for review flags, :mod:`vuurtoren_nlp.ocr_review`) and the
    cleaned page image the boxes refer to."""
    from vuurtoren_nlp.course import data_to_blocks

    page = recognize(img, code)
    data = page.data
    confs = [
        float(c)
        for t, c in zip(data["text"], data["conf"], strict=True)
        if str(t).strip() and float(c) >= 0
    ]
    blocks = data_to_blocks(data, page.width, page.height)
    return blocks, confs, page_words(data, page.width, page.height, 1), page.image


def load_images(data: bytes) -> list[Image.Image]:
    """Decode an image upload (all its frames) into PIL images.

    Raises:
        ServiceError: 415 if the file is not a supported image, 413 if too big.
    """
    try:
        img = Image.open(io.BytesIO(data))
        n_frames = getattr(img, "n_frames", 1)
        if n_frames > MAX_FRAMES:
            raise ServiceError(413, f"Too many image frames (limit {MAX_FRAMES}).")
        frames = []
        for i in range(n_frames):
            img.seek(i)
            frames.append(img.copy())
        return frames
    except Image.DecompressionBombError as e:
        raise ServiceError(413, "Image too large (too many pixels).") from e
    except (UnidentifiedImageError, OSError) as e:
        raise ServiceError(415, "Unsupported file: expected PDF, PNG, JPEG, WebP or TIFF.") from e


def load_photo(data: bytes) -> Image.Image:
    """Decode a photo of one page: only its first frame, and a file with several is refused.

    Raises:
        ServiceError: 422 for several frames, 415 if not a supported image, 413 if too big.
    """
    try:
        img = Image.open(io.BytesIO(data))
        if getattr(img, "n_frames", 1) > 1:
            img.close()
            raise ServiceError(422, "A photo holds one page, not several frames.")
        img.load()
        return img
    except Image.DecompressionBombError as e:
        raise ServiceError(413, "Image too large (too many pixels).") from e
    except (UnidentifiedImageError, OSError) as e:
        raise ServiceError(415, "Unsupported file: expected PNG, JPEG, WebP or TIFF.") from e


def iter_pages(
    data: bytes, previews: bool = False
) -> Iterator[tuple[str | None, Image.Image | None]]:
    """The pages of an upload as ``(text layer, image)``: PDF pages via
    :func:`vuurtoren_nlp.pdf.iter_pdf_pages` (text layer kept where usable), image frames as
    ``(None, frame)``."""
    if is_pdf(data):
        yield from iter_pdf_pages(data, preview_side=PREVIEW_LONG_SIDE if previews else 0)
        return
    for frame in load_images(data):
        yield None, frame


def run_ocr(data: bytes, lang: str, review: bool = False) -> dict[str, object]:
    """OCR an image/PDF upload. Returns ``{"text", "confidence", "pages"}``.

    With the scan engine on the server the pages are read like a scan (:func:`run_scan_ocr`);
    otherwise as below.

    PDF pages with a usable text layer keep it (:func:`vuurtoren_nlp.pdf.text_layer_ok`); the
    others are recognised. ``confidence`` is the mean word confidence of the recognised words
    in 0..1 (1 when every page had a text layer, 0 if no words were found). The text is
    cleaned with :func:`vuurtoren_nlp.cleanup.clean_pages` (de-hyphenation, re-flow, headers).

    With ``review`` the result also has ``"review": {"pages": [...], "flags": [...]}``: per page
    its mean confidence, a downscaled image (WebP data URL) and its size, and the words of the
    cleaned text that may be misread (:func:`vuurtoren_nlp.ocr_review.find_flags`). Images and
    word boxes show the cleaned page (:mod:`vuurtoren_nlp.straighten`).
    """
    code = ensure_engine(lang)
    from vuurtoren_nlp import scan_read

    if scan_read.reader().available():
        return run_scan_ocr(data, lang, review)
    page_texts: list[str] = []
    all_confs: list[float] = []
    words: list[OcrWord] = []
    pages: list[dict[str, object]] = []
    layer_only = True
    for n, (layer, img) in enumerate(iter_pages(data, previews=review), start=1):
        if layer is not None:
            page_texts.append(layer)
            confs: list[float] = []
            shown = img
            page_conf = 1.0
        else:
            assert img is not None
            layer_only = False
            page = recognize(img, code)
            text, confs = words_to_text(page.data)
            page_texts.append(text)
            all_confs += confs
            shown = page.image
            page_conf = round(sum(confs) / len(confs) / 100, 3) if confs else 0.0
            if review:
                words += page_words(page.data, page.width, page.height, n)
        if review and shown is not None:
            preview = preview_webp(shown)
            pw, ph = _webp_size(preview)
            pages.append(
                {
                    "n": n,
                    "confidence": page_conf,
                    "image": data_url(preview),
                    "width": pw,
                    "height": ph,
                }
            )
    if all_confs:
        confidence = sum(all_confs) / len(all_confs) / 100
    else:
        confidence = 1.0 if layer_only and any(t.strip() for t in page_texts) else 0.0
    text = clean_pages(page_texts)
    out: dict[str, object] = {
        "text": text,
        "confidence": round(confidence, 3),
        "pages": len(page_texts),
    }
    if review:
        out["review"] = {
            "pages": pages,
            "flags": find_flags(text, words, lang),
        }
    return out


def run_scan_ocr(data: bytes, lang: str, review: bool = False) -> dict[str, object]:
    """:func:`run_ocr` through the scan engine: the ``OcrResult`` of ``/ocr/pages``, with page
    pictures.

    Each image, and each PDF page without a usable text layer, is read by
    :func:`vuurtoren_nlp.scan_read.read_photo` with no hint (straightened first,
    :func:`vuurtoren_nlp.scan_read.page_image`), in memory, and its images are closed
    once read (and its preview made). Pages keep their order: a run of text-layer pages is read
    as ``/extract/pdf`` reads it, with its outline (:func:`vuurtoren_nlp.pdf.layer_text`), a run
    of scanned pages by :func:`vuurtoren_nlp.scan_pages.run_scan_pages`, and the runs are joined
    by a blank line. ``blocks``, ``left_out``, ``outline`` and flags point into the whole text;
    text-layer pages add outline entries only. The outline is sent only when a page was scanned,
    and not when a text layer's outline is unknown, so the app may guess.
    ``title`` is the scan's title when the text starts with scanned pages. ``confidence`` is the
    scanned runs' confidence weighted by their words (as :func:`run_ocr` when no page was
    scanned). With ``review`` every page has a preview, a scanned one of the image it was read
    from, so the flags' boxes line up.
    """
    from vuurtoren_nlp import scan_read
    from vuurtoren_nlp.models import ScanPage
    from vuurtoren_nlp.offsets import utf16
    from vuurtoren_nlp.scan_pages import run_scan_pages

    # (scanned, its pages: (0-based index, text layer) or ScanPages)
    runs: list[tuple[bool, list[Any]]] = []
    previews: list[dict[str, object]] = []
    for n, (layer, img) in enumerate(iter_pages(data, previews=review), start=1):
        scanned = layer is None
        page: tuple[int, str] | ScanPage
        if layer is not None:
            page, conf, shown = (n - 1, layer), 1.0, img
        else:
            assert img is not None
            upright = ImageOps.exif_transpose(img)
            shown = scan_read.page_image(upright, None)
            if upright is not shown and upright is not img:
                upright.close()
            page = scan_read.read_photo(shown, n, None)
            known = [w.conf for w in page.words if w.conf is not None]
            conf = round(sum(known) / len(known), 3) if known else 0.0
        if review and shown is not None:
            preview = preview_webp(shown)
            pw, ph = _webp_size(preview)
            previews.append(
                {"n": n, "confidence": conf, "image": data_url(preview), "width": pw, "height": ph}
            )
        # The page is read: its images go now, not at the end of the upload.
        if shown is not None and shown is not img:
            shown.close()
        if img is not None:
            img.close()
        if runs and runs[-1][0] == scanned:
            runs[-1][1].append(page)
        else:
            runs.append((scanned, [page]))

    parts: list[str] = []
    at = at16 = 0  # where the next run's text starts: code points, UTF-16 code units
    blocks: list[dict[str, Any]] = []
    left_out: list[dict[str, Any]] = []
    outline: list[dict[str, Any]] | None = []
    flags: list[dict[str, Any]] = []
    title: str | None = None
    weighted = words = 0.0
    for i, (scanned, pages) in enumerate(runs):
        if scanned:
            out: dict[str, Any] = run_scan_pages(pages, lang, review, scan_read.reader().thresholds)
        else:
            text, known = layer_text(data, [i for i, _ in pages], [t for _, t in pages])
            out = {"text": text, "outline": known}
        text = str(out["text"])
        if text and parts:
            at, at16 = at + 2, at16 + 2
        if scanned:
            n_words = sum(len(p.words) for p in pages)
            weighted += float(out["confidence"]) * n_words
            words += n_words
            if i == 0 and "title" in out:
                title = out["title"]
            blocks += [{**b, "offset": b["offset"] + at16} for b in out["blocks"]]
            left_out += [{**b, "at": b["at"] + at16} for b in out["left_out"]]
            if review:
                flags += [
                    {**f, "start": f["start"] + at, "end": f["end"] + at}
                    for f in out["review"]["flags"]
                ]
        if outline is not None:
            # Unknown for one part (a text layer's outline pass failed): unknown for the text.
            outline = (
                None
                if out["outline"] is None
                else outline + [{**o, "char": o["char"] + at16} for o in out["outline"]]
            )
        if text:
            parts.append(text)
            at, at16 = at + len(text), at16 + utf16(text, len(text))
    any_scanned = any(scanned for scanned, _ in runs)
    joined = "\n\n".join(parts)
    # No scanned page: as run_ocr, 1 for a text from text layers alone.
    confidence = weighted / words if words else float(not any_scanned and bool(joined.strip()))
    result: dict[str, object] = {
        "text": joined,
        "confidence": round(confidence, 3),
        "pages": sum(len(pages) for _, pages in runs),
    }
    if any_scanned:
        result |= {"blocks": blocks, "left_out": left_out}
        if outline is not None:
            result["outline"] = outline
    if title is not None:
        result["title"] = title
    if review:
        result["review"] = {"pages": previews, "flags": flags[:MAX_FLAGS]}
    return result


def _webp_size(webp: bytes) -> tuple[int, int]:
    with Image.open(io.BytesIO(webp)) as im:
        return im.size
