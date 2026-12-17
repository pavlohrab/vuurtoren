"""Service-level errors that map to ``{"detail": ...}`` JSON responses."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable, Coroutine
from typing import Any

from fastapi import UploadFile
from fastapi.routing import APIRoute
from starlette.formparsers import MultiPartException, MultiPartParser
from starlette.requests import Request
from starlette.responses import Response


class ServiceError(Exception):
    """An error with an HTTP status and a message safe to show to API clients."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


MAX_UPLOAD_BYTES = 30 * 1024 * 1024
"""Upload size limit for PDFs and images (30 MB)."""


async def read_upload(file: UploadFile, limit: int = MAX_UPLOAD_BYTES) -> bytes:
    """Read an uploaded file fully, failing with 413 as soon as it exceeds ``limit`` bytes.

    Raises:
        ServiceError: 413 if too large, 400 if empty.
    """
    chunks: list[bytes] = []
    size = 0
    while chunk := await file.read(1 << 20):
        size += len(chunk)
        if size > limit:
            raise ServiceError(413, f"File too large (limit {limit // (1024 * 1024)} MB).")
        chunks.append(chunk)
    if size == 0:
        raise ServiceError(400, "Uploaded file is empty.")
    return b"".join(chunks)


async def take_photo(file: UploadFile) -> bytes:
    """Read a scanned page's photo and close the upload at once.

    The route parses its form with :class:`InMemoryForm`, so the upload is in memory; closing
    it drops that copy before the page is read, and the photo is held only as the bytes returned
    here.
    """
    try:
        return await read_upload(file)
    finally:
        await file.close()


FORM_EXTRA_BYTES = (1 << 20) + (64 << 10)
"""What a page's form may hold besides the photo: the hint (Starlette's 1 MB field limit) and
the multipart headers."""


def _too_large() -> ServiceError:
    return ServiceError(413, f"File too large (limit {MAX_UPLOAD_BYTES // (1024 * 1024)} MB).")


async def _capped(stream: AsyncIterator[bytes], cap: int) -> AsyncIterator[bytes]:
    size = 0
    async for chunk in stream:
        size += len(chunk)
        if size > cap:
            raise _too_large()
        yield chunk


class InMemoryForm(APIRoute):
    """A route whose multipart form stays in memory.

    Starlette spools a file part past 1 MB to a temporary file while it parses the form. This
    route parses the form itself, before FastAPI reads it, with a spool as large as the whole
    body may be (the upload limit and :data:`FORM_EXTRA_BYTES`), so no part reaches the disk.
    A larger body is refused with 413 as soon as it passes that size.
    """

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handle = super().get_route_handler()

        async def route(request: Request) -> Response:
            ctype = request.headers.get("content-type", "")
            if ctype.split(";", 1)[0].strip().lower() == "multipart/form-data":
                cap = MAX_UPLOAD_BYTES + FORM_EXTRA_BYTES
                length = request.headers.get("content-length", "")
                if length.isdigit() and int(length) > cap:
                    raise _too_large()
                parser = MultiPartParser(
                    request.headers, _capped(request.stream(), cap), max_files=1, max_fields=10
                )
                parser.spool_max_size = cap
                try:
                    # FastAPI's request.form() answers this parsed form (Starlette caches it).
                    request._form = await parser.parse()
                except MultiPartException as e:
                    raise ServiceError(400, e.message) from e
            return await handle(request)

        return route
