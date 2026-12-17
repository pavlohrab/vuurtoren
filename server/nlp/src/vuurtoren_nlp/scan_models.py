"""The model files of the scan engine (`scan_read`): PP-OCRv5 mobile detection, Latin recognition.

RapidOCR's wheel holds only its default models (PP-OCRv6 small, which ``/ocr`` uses). The scan
engine reads with the PP-OCRv5 mobile models (``.plan/notes/mlkit/compare-3.md``: more words right
on the reference pages, half the time per page), 12.7 MB together. They are downloaded once, at
build time: the Docker image (``OCR=1``) and the desktop sidecar fetch them with
``scripts/fetch_scan_models.py``, which checks each file's size and SHA-256 against the list
below (the values RapidOCR 3.10 pins for the same files). The server never downloads them while
it runs. The line-angle model comes with the wheel.

The files live in ``$VUURTOREN_SCAN_MODELS``, else in ``scan_models/`` next to this file (the
place the image and the sidecar use; git ignores it).
"""

from __future__ import annotations

import hashlib
import os
import urllib.request
from pathlib import Path
from typing import IO, NamedTuple

BASE = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5"


class Model(NamedTuple):
    name: str
    url: str
    sha256: str
    size: int


MODELS: tuple[Model, ...] = (
    Model(
        "ch_PP-OCRv5_det_mobile.onnx",
        f"{BASE}/det/ch_PP-OCRv5_det_mobile.onnx",
        "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae",
        4_819_576,
    ),
    Model(
        "latin_PP-OCRv5_rec_mobile.onnx",
        f"{BASE}/rec/latin_PP-OCRv5_rec_mobile.onnx",
        "b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a",
        7_904_513,
    ),
)
DET, REC = (m.name for m in MODELS)


def model_dir() -> Path:
    raw = os.environ.get("VUURTOREN_SCAN_MODELS", "").strip()
    return Path(raw).expanduser() if raw else Path(__file__).with_name("scan_models")


def present() -> bool:
    """True when every model file is in :func:`model_dir` at its pinned size."""
    d = model_dir()
    return all((d / m.name).is_file() and (d / m.name).stat().st_size == m.size for m in MODELS)


def _open(url: str) -> IO[bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": "vuurtoren"})
    return urllib.request.urlopen(req, timeout=120)  # noqa: S310 (pinned https URLs)


def fetch(target: Path) -> None:
    """Download the model files into ``target``; a file whose size or SHA-256 differs from the
    pinned one is not kept, and the error names it."""
    target.mkdir(parents=True, exist_ok=True)
    for m in MODELS:
        part = target / (m.name + ".part")
        digest, size = hashlib.sha256(), 0
        try:
            with _open(m.url) as src, part.open("wb") as out:
                while chunk := src.read(1 << 20):
                    digest.update(chunk)
                    size += len(chunk)
                    out.write(chunk)
            if size != m.size or digest.hexdigest() != m.sha256:
                raise RuntimeError(
                    f"{m.name}: got {size} bytes with SHA-256 {digest.hexdigest()}, "
                    f"expected {m.size} bytes with {m.sha256}"
                )
            os.replace(part, target / m.name)
        finally:
            part.unlink(missing_ok=True)
