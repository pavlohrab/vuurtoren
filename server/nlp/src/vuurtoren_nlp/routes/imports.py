"""Imports: web pages, PDFs, photos, OCR and the course OCR jobs."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, File, Query, UploadFile
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from vuurtoren_nlp.course import COURSE_MAX_UPLOAD_BYTES, CourseOcr
from vuurtoren_nlp.errors import ServiceError, read_upload
from vuurtoren_nlp.extract_url import extract_from_url
from vuurtoren_nlp.models import (
    ExtractUrlRequest,
    OcrResult,
    OcrTextRequest,
    PdfExtraction,
    UrlExtraction,
)
from vuurtoren_nlp.ocr import OCR_LANGS, run_ocr
from vuurtoren_nlp.pdf import cover_thumbnail, extract_pdf
from vuurtoren_nlp.scan_text import run_text_ocr

router = APIRouter()


@router.post("/extract/url")
def extract_url_endpoint(req: ExtractUrlRequest) -> UrlExtraction:
    """Fetch a web page (SSRF-protected) and return its main article text."""
    return UrlExtraction(**extract_from_url(req.url))


@router.post("/extract/pdf")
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

    ``review=true`` adds ``review``: page images and the words that may be misread, with
    suggestions (see :mod:`vuurtoren_nlp.ocr_review`).
    """
    data = await read_upload(file)
    return OcrResult(**await run_in_threadpool(run_ocr, data, lang, review))


@router.post("/ocr/text", response_model_exclude_none=True)
async def ocr_text_endpoint(req: OcrTextRequest) -> OcrResult:
    """Pages read on the phone (ML Kit words, boxes and 0-1 confidences) -> the same answer as
    ``/ocr``. Needs no OCR engine. ``review.pages[].image`` is empty: the photos stay on the phone.
    """
    return OcrResult(**await run_in_threadpool(run_text_ocr, req.pages, req.lang, req.review))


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
