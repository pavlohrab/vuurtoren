"""The model files of the scan engine: PP-OCRv5 mobile reading, PP-DocLayoutV4 page layout.

RapidOCR's wheel holds only its default models (PP-OCRv6 small, which ``/ocr`` uses). The scan
engine reads with the PP-OCRv5 mobile models (``.plan/notes/mlkit/compare-3.md``: more words right
on the reference pages, half the time per page), 12.7 MB together. They are downloaded once, at
build time: the Docker image (``OCR=1``) and the desktop sidecar fetch them with
``scripts/fetch_scan_models.py``, which checks each file's size and SHA-256 against the list
below (the values RapidOCR 3.10 pins for the same files). The server never downloads them while
it runs. The line-angle model comes with the wheel.

The page layout detector is PP-DocLayoutV4 in PaddlePaddle's own ONNX export (Apache-2.0),
https://huggingface.co/PaddlePaddle/PP-DocLayoutV4_onnx at revision beb3488e, run on ONNX Runtime
on the CPU: ``inference.onnx`` (136,832,715 bytes) and ``inference.yml`` (1,482 bytes, the class
names and input size; the repository has no labels JSON), SHA-256 in ``LAYOUT``. On the nine
reference pages the export gives the same regions as V4 through Paddle: 9/19 headings marked and
5/33 furniture blocks kept, against 7/19 and 5/33 for V3
(``.plan/notes/mlkit/reading-import-research.md``, "Layout detectors"). It is fetched and checked
with the reader's models.

The files live in ``$VUURTOREN_SCAN_MODELS``, else in ``scan_models/`` next to this file (the
place the image and the sidecar use; git ignores it). ``$VUURTOREN_LAYOUT_MODELS`` moves the
detector's two files elsewhere.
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

LAYOUT_BASE = (
    "https://huggingface.co/PaddlePaddle/PP-DocLayoutV4_onnx/resolve/"
    "beb3488e0d7f3a3610d5dc9c2277de8fbdf40d1c"
)
LAYOUT: tuple[Model, ...] = (
    Model(
        "PP-DocLayoutV4.onnx",
        f"{LAYOUT_BASE}/inference.onnx",
        "47e158c877ba082674a00463e01a52aa84917f3ba5a2c77731688c85eb4b6e75",
        136_832_715,
    ),
    Model(
        "PP-DocLayoutV4.yml",
        f"{LAYOUT_BASE}/inference.yml",
        "12073ce49d0f7c96fc5ad5ebda2098267913b6b4a21fe453a9085765034ee408",
        1_482,
    ),
)
LAYOUT_ONNX, LAYOUT_LABELS = (m.name for m in LAYOUT)


def model_dir() -> Path:
    raw = os.environ.get("VUURTOREN_SCAN_MODELS", "").strip()
    return Path(raw).expanduser() if raw else Path(__file__).with_name("scan_models")


def layout_dir() -> Path:
    raw = os.environ.get("VUURTOREN_LAYOUT_MODELS", "").strip()
    return Path(raw).expanduser() if raw else model_dir()


def _all_in(d: Path, models: tuple[Model, ...]) -> bool:
    return all((d / m.name).is_file() and (d / m.name).stat().st_size == m.size for m in models)


def present() -> bool:
    """True when every reader model file is in :func:`model_dir` at its pinned size."""
    return _all_in(model_dir(), MODELS)


def layout_present() -> bool:
    """True when both detector files are in :func:`layout_dir` at their pinned size."""
    return _all_in(layout_dir(), LAYOUT)


def _open(url: str) -> IO[bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": "vuurtoren"})
    return urllib.request.urlopen(req, timeout=120)  # noqa: S310 (pinned https URLs)


def fetch(target: Path, layout_target: Path | None = None) -> None:
    """Download the reader's model files into ``target`` and the detector's into
    ``layout_target`` (default ``target``); a file whose size or SHA-256 differs from the pinned
    one is not kept, and the error names it."""
    places = [(target, m) for m in MODELS] + [(layout_target or target, m) for m in LAYOUT]
    for folder, m in places:
        folder.mkdir(parents=True, exist_ok=True)
        part = folder / (m.name + ".part")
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
            os.replace(part, folder / m.name)
        finally:
            part.unlink(missing_ok=True)
