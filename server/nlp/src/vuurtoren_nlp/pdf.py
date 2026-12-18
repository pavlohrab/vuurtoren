"""PDF text extraction and rasterisation via pypdfium2 (BSD/Apache).

Each page is judged on its own (:func:`text_layer_ok`): a page whose text layer is missing,
nearly empty or not Dutch is read by OCR, the other pages keep their text layer. A text layer
is "not Dutch" when fewer than :data:`MIN_DUTCH_SHARE` of its words are Dutch words in the
server's lexicon (wordfreq, the dictionary, simplemma, two-part compounds); that catches broken
font encodings and the poor OCR layers some scanners add. Pages with fewer than
:data:`MIN_WORDS_FOR_SHARE` words are not judged by that share.
"""

from __future__ import annotations

import logging
import re
import statistics
import threading
import time
from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Collection, Iterator, Sequence
from typing import TYPE_CHECKING

from vuurtoren_nlp.cleanup import clean_page_lines, normalize_text, running_lines
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.offsets import utf16

if TYPE_CHECKING:
    from PIL.Image import Image
    from pypdfium2 import PdfDocument

log = logging.getLogger(__name__)

# PDFium is not thread-safe, and FastAPI runs sync endpoints in a thread pool.
PDFIUM_LOCK = threading.RLock()

MIN_ALNUM_PER_PAGE = 25
"""Average alphanumeric characters per page below which a PDF is a scan (no OCR engine)."""
MIN_TEXT_LAYER_CHARS = 40
"""A page needs at least this many letters/digits in its text layer to skip OCR."""
MIN_DUTCH_SHARE = 0.7
"""Share of a text layer's words that must be Dutch words for the page to skip OCR."""
MIN_WORDS_FOR_SHARE = 12
SHARE_SAMPLE = 300
"""Words of a page checked against the lexicon (the first ones)."""
MAX_PAGES = 300
MAX_OCR_PAGES = 60
OCR_DPI = 300
_WORD = re.compile(r"[^\W\d_]{2,}")
HEADING_RATIO = 1.12
"""A line in type at least this many times the body size is a heading. Measured on the four
research PDFs (stb, kst, wiki-vuurtoren, pshal): their headings stand at 1.17 to 2.9 times the
body size, the larger body text of pshal at 1.11 and the cover lines of stb and kst at 1.05."""
HEADING_WEIGHT = 600
"""A line at body size or larger with at least this font weight is a heading."""
HEADING_MAX_WORDS = 14
_BOLD_NAME = re.compile(r"bold|black|heavy", re.IGNORECASE)
OUTLINE_SECONDS = 5.0
"""Time the outline pass of one PDF may take inside :data:`PDFIUM_LOCK`; over it the PDF
gets no outline and the app guesses its headings."""
_now = time.monotonic


class _OverBudget(Exception):
    """The outline pass ran past its :data:`OUTLINE_SECONDS`."""


def _check(deadline: float | None) -> None:
    if deadline is not None and _now() > deadline:
        raise _OverBudget


def dutch_share(text: str) -> tuple[float, int]:
    """Share of the words (two or more letters) of ``text`` that are Dutch, and their count."""
    from vuurtoren_nlp.ocr_review import is_known

    words = _WORD.findall(text)[:SHARE_SAMPLE]
    if not words:
        return 0.0, 0
    return sum(is_known(w, "nl") for w in words) / len(words), len(words)


def text_layer_ok(text: str) -> bool:
    """True when a page's text layer can be used as it is (see the module docstring)."""
    if sum(c.isalnum() for c in text) < MIN_TEXT_LAYER_CHARS:
        return False
    share, n = dutch_share(text)
    return n < MIN_WORDS_FOR_SHARE or share >= MIN_DUTCH_SHARE


def is_pdf(data: bytes) -> bool:
    """True if the bytes start with the PDF magic (allowing leading junk within 1 KB)."""
    return b"%PDF-" in data[:1024]


def _open(data: bytes):  # noqa: ANN202 (pypdfium2 type is optional at import time)
    import pypdfium2 as pdfium

    try:
        return pdfium.PdfDocument(data)
    except pdfium.PdfiumError as e:
        msg = str(e).lower()
        if "password" in msg:
            raise ServiceError(422, "The PDF is password-protected.") from e
        raise ServiceError(422, "The file could not be read as a PDF.") from e


def extract_pdf(data: bytes) -> dict[str, object]:
    """Extract cleaned text from a text-based PDF.

    Returns ``{"title", "text", "pages", "needs_ocr"}``. ``needs_ocr`` is true when a page has
    no usable text layer (:func:`text_layer_ok`) and an OCR engine is installed: then ``/ocr``
    reads those pages and keeps the text layer of the others. Without an OCR engine it is true
    only for a scan (almost no text at all), and ``text`` holds whatever the text layer has.

    Raises:
        ServiceError: 415 if not a PDF, 422 if unreadable/encrypted, 413 if too many pages.
    """
    if not is_pdf(data):
        raise ServiceError(415, "The file is not a PDF.")
    with PDFIUM_LOCK:
        pdf = _open(data)
    try:
        with PDFIUM_LOCK:
            n_pages = len(pdf)
            if n_pages > MAX_PAGES:
                raise ServiceError(413, f"Too many pages (limit {MAX_PAGES}).")
            raw_pages: list[str] = []
            for i in range(n_pages):
                page = pdf[i]
                try:
                    textpage = page.get_textpage()
                    raw_pages.append(textpage.get_text_range())
                    textpage.close()
                finally:
                    page.close()
            meta = pdf.get_metadata_dict()
        alnum = sum(c.isalnum() for p in raw_pages for c in p)
        needs_ocr = n_pages == 0 or alnum < MIN_ALNUM_PER_PAGE * n_pages
        if not needs_ocr and _ocr_installed():
            needs_ocr = not all(text_layer_ok(p) for p in raw_pages)
        paragraphs, page_starts, line_starts = clean_page_lines(raw_pages)
        text = "\n\n".join(paragraphs)
        # A scan's headings come from its OCR route, not from the little text it has.
        outline = None
        if not needs_ocr:
            with PDFIUM_LOCK:
                text, outline = _outline(pdf, text, page_starts, line_starts)
    finally:
        with PDFIUM_LOCK:
            pdf.close()
    return {
        "title": (meta.get("Title") or "").strip(),
        "text": text,
        "pages": n_pages,
        "needs_ocr": needs_ocr,
        "outline": outline,
    }


def layer_text(
    data: bytes, pages: Sequence[int], texts: Sequence[str]
) -> tuple[str, list[dict] | None]:
    """Some pages of a PDF read from their text layer, as :func:`extract_pdf` gives them: the
    cleaned text of ``texts`` (the layers of the 0-based ``pages``, the other pages left empty)
    with its outline (:func:`_outline` on those pages only; None when unknown). For the
    text-layer pages of a PDF ``/ocr`` reads.
    """
    with PDFIUM_LOCK:
        pdf = _open(data)
    try:
        with PDFIUM_LOCK:
            raw = [""] * len(pdf)
        for i, t in zip(pages, texts, strict=True):
            raw[i] = t
        paragraphs, page_starts, line_starts = clean_page_lines(raw)
        with PDFIUM_LOCK:
            return _outline(pdf, "\n\n".join(paragraphs), page_starts, line_starts, set(pages))
    finally:
        with PDFIUM_LOCK:
            pdf.close()


def _outline(
    pdf: PdfDocument,
    text: str,
    page_starts: list[int],
    line_starts: list[list[int]],
    only: Collection[int] | None = None,
) -> tuple[str, list[dict] | None]:
    """``text`` with its headings split off, and its outline: from the bookmarks, else from
    the type (:func:`type_outline`). With ``only`` (0-based page indexes) just the bookmarks
    and type of those pages count. When the pass fails or runs past :data:`OUTLINE_SECONDS`,
    the text as it was and no outline, so the app guesses."""
    deadline = _now() + OUTLINE_SECONDS
    try:
        toc = _read_toc(pdf)
        if toc:
            if only is not None:
                toc = [b for b in toc if b[2] in only]
            return pdf_outline(toc, text, page_starts, line_starts, deadline=deadline)
        return type_outline(pdf, text, page_starts, line_starts, deadline=deadline, only=only)
    except _OverBudget:
        log.warning("pdf outline over its time budget")
    except Exception:  # noqa: BLE001 (a heading guess must not cost the text)
        log.exception("pdf outline failed")
    return text, None


def _read_toc(pdf: PdfDocument) -> list[tuple[int, str, int | None]]:
    """The bookmarks of ``pdf`` as ``(depth, title, page index)``; none when unreadable."""
    try:
        toc = []
        for bm in pdf.get_toc():
            dest = bm.get_dest()
            toc.append((bm.level, bm.get_title() or "", dest.get_index() if dest else None))
        return toc
    except Exception:  # noqa: BLE001 (a broken outline must not cost the text)
        return []


def _title_pattern(title: str) -> re.Pattern[str] | None:
    """The letters and digits of ``title`` with any punctuation or space between, ending on a
    word boundary and taking the punctuation right after it ("Artikel 2" matches "Artikel 2.")."""
    runs = re.findall(r"[^\W_]+", title)
    if not runs:
        return None
    body = r"\W*".join(map(re.escape, runs))
    return re.compile(r"\W*" + body + r"(?![^\W_])[^\w\s]*(?=\s|\Z)", re.IGNORECASE)


def _opens(para: str, m: re.Match[str]) -> bool:
    """True when a new sentence follows the title ``m`` at the start of ``para``: no mark
    after it but a full stop, then a word in uppercase or a digit."""
    tail = re.search(r"[^\w\s]*$", m.group()).group()
    rest = para[m.end() :].lstrip()
    return set(tail) <= set(".!?") and (rest[:1].isupper() or rest[:1].isdigit())


def pdf_outline(
    toc: list[tuple[int, str, int | None]],
    text: str,
    page_starts: list[int] | None = None,
    line_starts: list[list[int]] | None = None,
    *,
    on_page: bool = False,
    whole_lines: bool = False,
    deadline: float | None = None,
) -> tuple[str, list[dict]]:
    """Match bookmarks ``(depth, title, page index)`` to the paragraphs of ``text``.

    Each bookmark goes, in order, to the first paragraph that starts with the title's letters
    and digits (case, spaces and punctuation aside), or, with ``line_starts`` (for each
    paragraph the offsets where a line of the page text starts inside it), that has the title
    filling whole lines from one of those line starts; it is split there. The title ends at a
    space or the end of the paragraph, never inside a word. At the paragraph start the title may
    also open a longer line when a new sentence follows it (:func:`_opens`); with
    ``whole_lines`` (headings read from the type, which are whole lines) it may not. The search
    starts after the previous match, and not before the bookmark's page when ``page_starts``
    gives the index of each page's first paragraph, so a printed contents list does not take the
    match. A paragraph that goes on after the title is split there, so the heading is its own
    paragraph. A bookmark not found is left out. With ``on_page`` the search also ends with the
    bookmark's page (headings read from the page itself); it still checks the first paragraph of
    the next page, which holds the end of the page when a paragraph runs over. Level is depth +
    1, at most 3. Returns the new text and the outline (``char`` in UTF-16).

    Raises:
        _OverBudget: when the clock passes ``deadline``.
    """
    paragraphs = text.split("\n\n") if text else []
    lines = [list(x) for x in line_starts] if line_starts else [[] for _ in paragraphs]
    origin = list(range(len(paragraphs)))  # index of each paragraph before any split
    found: list[tuple[int, int, str]] = []  # (paragraph index, level, heading)
    cursor = 0
    for depth, title, page in toc:
        _check(deadline)
        pattern = _title_pattern(title)
        if pattern is None:
            continue
        start, end = cursor, len(paragraphs)
        if page_starts is not None and page is not None and 0 <= page < len(page_starts):
            start = max(cursor, bisect_left(origin, page_starts[page]))
            if on_page and page + 1 < len(page_starts):
                end = bisect_right(origin, page_starts[page + 1])
        for i in range(start, end):
            para = paragraphs[i]
            ends = {*lines[i], len(para)}  # where a page line ends (the next one starts)
            for at in [0, *lines[i]]:
                m = pattern.match(para, at)
                after = len(para) - len(para[m.end() :].lstrip()) if m else 0
                if m and (after in ends or (at == 0 and not whole_lines and _opens(para, m))):
                    break
            else:
                continue
            parts = [
                (para[:at].strip(), [x for x in lines[i] if x < at]),
                (para[at : m.end()].strip(), []),
                (para[after:].strip(), [x - after for x in lines[i] if x > after]),
            ]
            head_at = i + (1 if parts[0][0] else 0)
            parts = [p for p in parts if p[0]]
            paragraphs[i : i + 1] = [p for p, _ in parts]
            lines[i : i + 1] = [x for _, x in parts]
            origin[i : i + 1] = [origin[i]] * len(parts)
            found.append((head_at, min(max(depth + 1, 1), 3), paragraphs[head_at]))
            cursor = head_at + 1
            break
    offsets = []
    pos = 0
    for p in paragraphs:
        offsets.append(pos)
        pos += utf16(p, len(p)) + 2
    outline = [{"level": lv, "text": head, "char": offsets[i]} for i, lv, head in found]
    return "\n\n".join(paragraphs), outline


def _weight(tp, i: int) -> float:  # noqa: ANN001 (raw FPDF_TEXTPAGE)
    """The font weight of character ``i``; when the PDF gives none (the standard fonts),
    700 for a font named bold, black or heavy and 400 for any other."""
    import ctypes

    import pypdfium2.raw as pdfium_c

    weight = pdfium_c.FPDFText_GetFontWeight(tp, i)
    if weight > 0:
        return weight
    name = ctypes.create_string_buffer(128)
    pdfium_c.FPDFText_GetFontInfo(tp, i, name, len(name), None)
    return 700 if _BOLD_NAME.search(name.value.decode("latin-1")) else 400


def _page_lines(
    pdf: PdfDocument, index: int, deadline: float | None = None
) -> list[tuple[str, float, float]]:
    """The lines of one page as ``(text, size, weight)``: the median font size and weight of
    the line's characters. The size counts the text matrix, as many PDFs set the font at
    1 pt and scale it there. Checks ``deadline`` every 1024 characters."""
    import pypdfium2.raw as pdfium_c

    page = pdf[index]
    textpage = page.get_textpage()
    try:
        tp = textpage.raw
        n = pdfium_c.FPDFText_CountChars(tp)
        lines = []
        units: list[int] = []
        sizes: list[float] = []
        weights: list[float] = []
        matrix = pdfium_c.FS_MATRIX()
        for i in range(n + 1):
            if i % 1024 == 0:
                _check(deadline)
            code = pdfium_c.FPDFText_GetUnicode(tp, i) if i < n else 10
            if code == 13:
                continue
            if code != 10:
                units.append(code)
                if not chr(code).isspace():
                    pdfium_c.FPDFText_GetMatrix(tp, i, matrix)
                    scale = (matrix.c**2 + matrix.d**2) ** 0.5 or 1.0
                    sizes.append(round(pdfium_c.FPDFText_GetFontSize(tp, i) * scale, 1))
                    weights.append(_weight(tp, i))
                continue
            raw = "".join(map(chr, units)).encode("utf-16-le", "surrogatepass")
            line = normalize_text(raw.decode("utf-16-le", "replace")).replace("\n", " ")
            if line and sizes:
                lines.append((line, statistics.median(sizes), statistics.median(weights)))
            units, sizes, weights = [], [], []
        return lines
    finally:
        textpage.close()
        page.close()


def type_outline(
    pdf: PdfDocument,
    text: str,
    page_starts: list[int] | None = None,
    line_starts: list[list[int]] | None = None,
    *,
    deadline: float | None = None,
    only: Collection[int] | None = None,
) -> tuple[str, list[dict]]:
    """Headings from type size and weight, for a PDF without bookmarks (with ``only``, from
    those 0-based pages alone).

    A line is a level 2 heading when its type is at least :data:`HEADING_RATIO` times the
    body size (the most common size over the document's characters), or at body size or
    larger with a weight of at least :data:`HEADING_WEIGHT` and above the body weight (the
    most common weight, so a PDF set all in bold has no bold headings); it has at most
    :data:`HEADING_MAX_WORDS` words and is not a running line the cleanup removes. The lines
    are matched to ``text`` as bookmarks are (:func:`pdf_outline`), as whole lines.
    """
    pages = [
        _page_lines(pdf, i, deadline) if only is None or i in only else [] for i in range(len(pdf))
    ]
    chars: Counter[float] = Counter()
    weights: Counter[float] = Counter()
    for lines in pages:
        for line, size, weight in lines:
            n = sum(not c.isspace() for c in line)
            chars[size] += n
            weights[weight] += n
    if not chars:
        return text, []
    body = chars.most_common(1)[0][0]
    body_weight = weights.most_common(1)[0][0]
    running = running_lines(["\n".join(line for line, _, _ in lines) for lines in pages])
    toc: list[tuple[int, str, int | None]] = []
    for index, lines in enumerate(pages):
        k = 0
        while k < len(lines):
            # A run of lines in the same heading type; a run with a long line is body text set
            # large or bold. A line that starts in lowercase goes on the heading before it.
            _, size, weight = lines[k]
            run = []
            while k < len(lines) and lines[k][1:] == (size, weight) and k not in running[index]:
                run.append(lines[k][0])
                k += 1
            if not run:
                k += 1
                continue
            large = size >= HEADING_RATIO * body
            bold = weight >= HEADING_WEIGHT and weight > body_weight and size >= body
            if not (large or bold) or any(len(ln.split()) > HEADING_MAX_WORDS for ln in run):
                continue
            heads: list[str] = []
            for ln in run:
                if heads and ln[:1].islower():
                    heads[-1] += " " + ln
                else:
                    heads.append(ln)
            toc += [(1, h, index) for h in heads if len(h.split()) <= HEADING_MAX_WORDS]
    return pdf_outline(
        toc, text, page_starts, line_starts, on_page=True, whole_lines=True, deadline=deadline
    )


def _ocr_installed() -> bool:
    from vuurtoren_nlp.ocr import ocr_engine_name

    return ocr_engine_name() is not None


def iter_pdf_pages(
    data: bytes,
    dpi: int = OCR_DPI,
    max_ocr_pages: int = MAX_OCR_PAGES,
    preview_side: int = 0,
) -> Iterator[tuple[str | None, Image | None]]:
    """The pages of a PDF for OCR, in order, as ``(text, image)``.

    A page with a usable text layer (:func:`text_layer_ok`) gives its text, and with
    ``preview_side`` also a picture of the page about that many pixels on its long side; any
    other page gives ``(None, page rendered at dpi)``. Pages are rendered one at a time, when
    their turn comes.

    Raises:
        ServiceError: 413 for more than :data:`MAX_PAGES` pages or more than ``max_ocr_pages``
            pages to OCR, 422 if unreadable.
    """
    with PDFIUM_LOCK:
        pdf = _open(data)
    try:
        with PDFIUM_LOCK:
            n = len(pdf)
            if n > MAX_PAGES:
                raise ServiceError(413, f"Too many pages (limit {MAX_PAGES}).")
            texts = []
            for i in range(n):
                page = pdf[i]
                try:
                    tp = page.get_textpage()
                    texts.append(tp.get_text_range())
                    tp.close()
                finally:
                    page.close()
        usable = [text_layer_ok(t) for t in texts]
        if usable.count(False) > max_ocr_pages:
            raise ServiceError(413, f"Too many scanned pages (limit {max_ocr_pages}).")
        for i, text in enumerate(texts):
            if usable[i] and not preview_side:
                yield text, None
                continue
            with PDFIUM_LOCK:
                page = pdf[i]
                try:
                    scale = dpi / 72
                    if usable[i]:
                        scale = preview_side / max(*page.get_size(), 1.0)
                    img = page.render(scale=scale).to_pil().convert("RGB")
                finally:
                    page.close()
            yield (text if usable[i] else None), img
    finally:
        with PDFIUM_LOCK:
            pdf.close()


THUMB_WIDTH = 600
"""Width of a cover thumbnail; the height is 5/4 of it (the Library's 4:5 covers)."""


def cover_thumbnail(data: bytes) -> bytes:
    """A 4:5 WebP cover (600x750) of the first page of a PDF, or of an image.

    The page is scaled to cover the frame and cropped from the top (a page's title is there),
    an image is cropped around its centre.

    Raises:
        ServiceError: 415 if the bytes are neither a PDF nor an image, 422 if unreadable.
    """
    import io

    from PIL import Image, ImageOps, UnidentifiedImageError

    w, h = THUMB_WIDTH, THUMB_WIDTH * 5 // 4
    if is_pdf(data):
        with PDFIUM_LOCK:
            pdf = _open(data)
            try:
                if len(pdf) == 0:
                    raise ServiceError(422, "The PDF has no pages.")
                page = pdf[0]
                try:
                    pw, _ = page.get_size()
                    img = page.render(scale=max(w / max(pw, 1.0), 0.1)).to_pil().convert("RGB")
                finally:
                    page.close()
            finally:
                pdf.close()
        centering = (0.5, 0.0)
    else:
        try:
            src = Image.open(io.BytesIO(data))
            src.draft("RGB", (w * 2, h * 2))
            img = ImageOps.exif_transpose(src).convert("RGB")
        except (UnidentifiedImageError, OSError) as e:
            raise ServiceError(415, "The file is not a PDF or an image.") from e
        centering = (0.5, 0.5)
    thumb = ImageOps.fit(img, (w, h), Image.Resampling.LANCZOS, centering=centering)
    out = io.BytesIO()
    thumb.save(out, "WEBP", quality=80, method=4)
    return out.getvalue()
