"""Fetch the scan engine's model files (PP-OCRv5 mobile detection and Latin recognition).

Usage (from server/nlp)::

    uv run python scripts/fetch_scan_models.py [target]

``target`` defaults to where the server looks (``vuurtoren_nlp.scan_models.model_dir``). Each
file's size and SHA-256 are checked against the pinned list in ``scan_models.py``. The Docker
image (``OCR=1``) and the desktop sidecar run this at build time.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from vuurtoren_nlp import scan_models  # noqa: E402


def main() -> None:
    target = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else scan_models.model_dir()
    scan_models.fetch(target)
    for m in scan_models.MODELS:
        print(f"{m.name}: {m.size} bytes, SHA-256 checked, in {target}")


if __name__ == "__main__":
    main()
