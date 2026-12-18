"""Imports: web pages, PDFs, photos, OCR and the course OCR jobs."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import Response
from PIL import ImageOps
from starlette.concurrency import run_in_threadpool

from vuurtoren_nlp import layout_detect, scan_read
from vuurtoren_nlp.course import COURSE_MAX_UPLOAD_BYTES, CourseOcr
from vuurtoren_nlp.errors import InMemoryForm, ServiceError, read_upload, take_photo
from vuurtoren_nlp.extract_url import extract_from_url
from vuurtoren_nlp.models import (
    ExtractUrlRequest,
    OcrResult,
    OcrTextRequest,
    PdfExtraction,
    ScanPage,
    ScanPageRead,
    UrlExtraction,
)
from vuurtoren_nlp.ocr import OCR_LANGS, load_photo, run_ocr
from vuurtoren_nlp.ocr_review import data_url, preview_webp
from vuurtoren_nlp.pdf import cover_thumbnail, extract_pdf
from vuurtoren_nlp.scan_pages import run_scan_pages
from vuurtoren_nlp.scan_text import run_text_ocr

router = APIRouter()


@router.post("/extract/url", response_model_exclude_none=True)
def extract_url_endpoint(req: ExtractUrlRequest) -> UrlExtraction:
    """Fetch a web page (SSRF-protected) and return its main article text."""
    return UrlExtraction(**extract_from_url(req.url))


@router.post("/extract/pdf", response_model_exclude_none=True)
async def extract_pdf_endpoint(file: Annotated[UploadFile, File()]) -> PdfExtraction:
    """Extract text from a text-layer PDF; ``needs_ocr`` flags scans."""
    data = await read_upload(file)
    # Parsing is blocking: run it in the threadpool so the event loop keeps serving requests.
    return PdfExtraction(**await run_in_threadpool(extract_pdf, data))


@router.post("/thumbnail")
async def thumbnail_endpoint(file: Annotated[UploadFile, File()]) -> Response:
    """A 600x750 WebP cover of a PDF's first page or of a photo (Library covers)."""
    data = await read_upload(file)
    webp = await run_in_threadpool(cover_thumbnail, data)
    return Response(content=webp, media_type="image/webp")


@router.post("/ocr", response_model_exclude_none=True)
async def ocr_endpoint(
    file: Annotated[UploadFile, File()],
    lang: Annotated[str, Query(pattern=f"^({'|'.join(OCR_LANGS)})$")] = "nl",
    review: bool = False,
) -> OcrResult:
    """OCR an image (png/jpg/webp/tiff) or a PDF. 503 if RapidOCR is not installed.

    With the scan engine the pages are read like a scan, with title, headings and blocks
    (:func:`vuurtoren_nlp.ocr.run_scan_ocr`). Every page is read in memory and dropped once read.

    ``review=true`` adds ``review``: page images and the words that may be misread, with
    suggestions (see :mod:`vuurtoren_nlp.ocr_review`).
    """
    data = await read_upload(file)
    return OcrResult(**await run_in_threadpool(run_ocr, data, lang, review))


@router.post("/ocr/text", response_model_exclude_none=True)
async def ocr_text_endpoint(req: OcrTextRequest) -> OcrResult:
    """Pages read on the phone (ML Kit words, boxes and 0-1 confidences) -> the same answer as
    ``/ocr``. Needs no OCR engine. ``review.pages[].image`` is empty: the photos stay on the phone.

    The app reads scans through ``/ocr/page`` and ``/ocr/pages``; this route stays for older app
    builds.
    """
    return OcrResult(**await run_in_threadpool(run_text_ocr, req.pages, req.lang, req.review))


def _read_page(data: bytes, n: int, hint: ScanPage | None) -> ScanPageRead:
    """Decode the photo, read it, and let go of the bytes and the image before answering.
    Without a hint the answer has a picture of the straightened page it read; such a photo
    needs the layout detector, and without it is sent to ``/ocr`` with 503."""
    photo = load_photo(data)
    del data
    img = read = None
    try:
        if hint is None and not layout_detect.ready():
            raise ServiceError(503, "The layout detector is not here: /ocr reads this photo.")
        # Upright first: the boxes are fractions of the upright page, so is its size.
        img = ImageOps.exif_transpose(photo)
        read = scan_read.page_image(img, hint)
        page = ScanPageRead(**dict(scan_read.read_photo(read, n, hint)))
        if hint is None:
            page.image = data_url(preview_webp(read))
    finally:
        for im in {id(i): i for i in (read, img, photo) if i is not None}.values():
            im.close()
        del photo, img, read
    return page


async def ocr_page_endpoint(
    photo: Annotated[UploadFile, File()],
    n: Annotated[int, Form(ge=1)],
    hint: Annotated[str | None, Form()] = None,
    lang: Annotated[str, Form(pattern="^(nl)$")] = "nl",
) -> ScanPageRead:
    """One scanned page: its photo (the scanner's cleaned page) and ML Kit's words as ``hint``
    -> the words the server's engine reads, with boxes in fractions of the page, in ML Kit's
    blocks, and the layout detector's regions when it is here (:mod:`vuurtoren_nlp.scan_read`).
    503 without the engine, and for a photo with no hint without the detector.

    The photo is read in memory: the upload is closed before reading, nothing is written to
    disk, logged or cached. The answer holds no image, except for a photo sent without a hint
    (chosen on a computer): it is straightened before reading, so the answer has a small picture
    of the page as read (``image``) for the check screen to draw the boxes on.
    """
    reader = scan_read.reader()
    if not reader.available():
        raise ServiceError(503, reader.missing())
    layout = None
    if hint is not None:
        try:
            layout = ScanPage.model_validate_json(hint)
        except ValueError as e:
            raise ServiceError(422, "hint is not a scanned page.") from e
        if layout.n != n:
            raise ServiceError(422, "hint is for another page.")
    data = await take_photo(photo)
    return await run_in_threadpool(_read_page, data, n, layout)


router.add_api_route(
    "/ocr/page",
    ocr_page_endpoint,
    methods=["POST"],
    route_class_override=InMemoryForm,
    response_model_exclude_unset=True,
)


@router.post("/ocr/pages", response_model_exclude_none=True)
async def ocr_pages_endpoint(req: OcrTextRequest) -> OcrResult:
    """The pages of a scan, as ``/ocr/page`` read them -> one text in reading order with title,
    paragraphs and flags (:mod:`vuurtoren_nlp.scan_pages`). Needs no engine.

    The repairs and flags use the engine's thresholds, so a page another engine read (``engine``
    unset or different, as ML Kit's words on ``/ocr/text``) is refused with 422.
    """
    reader = scan_read.reader()
    if any(p.engine != reader.name for p in req.pages):
        raise ServiceError(422, "These pages were not read by /ocr/page on this server.")
    th = reader.thresholds
    return OcrResult(**await run_in_threadpool(run_scan_pages, req.pages, req.lang, req.review, th))


# --------------------------------------------------------------------------- courses (C1)

_course_ocr = CourseOcr()


@router.post("/course/ocr")
async def course_ocr_start(
    file: Annotated[list[UploadFile], File()],
    lang: Annotated[str, Query(pattern=f"^({'|'.join(OCR_LANGS)})$")] = "nl",
) -> dict[str, object]:
    """Start a background OCR job over a PDF or page photos; poll ``GET /course/ocr/{id}``.

    Several ``file`` fields (photos of pages) are read in order as one book. The size limit
    applies to all files together.
    """
    datas: list[bytes] = []
    left = COURSE_MAX_UPLOAD_BYTES
    for f in file:
        try:
            data = await read_upload(f, left)
        except ServiceError as e:
            if e.status_code == 413:
                raise ServiceError(
                    413, f"Files too large (limit {COURSE_MAX_UPLOAD_BYTES // (1024 * 1024)} MB)."
                ) from e
            raise
        left -= len(data)
        datas.append(data)
    # Validation opens every file (and checks the OCR engine): blocking, so off the event loop.
    job = await run_in_threadpool(_course_ocr.start, datas, lang)
    return {"id": job.id, "total": job.total}


@router.get("/course/ocr/{job_id}")
def course_ocr_status(job_id: str, after: Annotated[int, Query(ge=0)] = 0) -> dict[str, object]:
    """Progress of an OCR job and its pages from index ``after`` (page text + layout blocks)."""
    return _course_ocr.get(job_id).view(after)


@router.get("/course/ocr/{job_id}/page/{n}/image")
def course_ocr_page_image(job_id: str, n: int) -> Response:
    """A small WebP of a page that has review flags (for the review screen's image crops)."""
    return Response(content=_course_ocr.preview(job_id, n), media_type="image/webp")


@router.post("/course/ocr/{job_id}/cancel")
def course_ocr_cancel(job_id: str) -> dict[str, str]:
    """Stop a job and drop its results from memory."""
    _course_ocr.cancel(job_id)
    return {"status": "cancelled"}
