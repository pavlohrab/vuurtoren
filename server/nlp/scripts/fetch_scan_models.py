"""Fetch the scan engine's model files (PP-OCRv5 mobile reading, PP-DocLayoutV4 page layout).

Usage (from server/nlp)::

    uv run python scripts/fetch_scan_models.py [target]

With ``target`` all files go there. Without it each goes where the server looks
(``scan_models.model_dir`` and ``scan_models.layout_dir``). Each file's size and SHA-256 are
checked against the pinned lists in ``scan_models.py``. The Docker image (``OCR=1``) and the
desktop sidecar run this at build time.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from vuurtoren_nlp import scan_models  # noqa: E402


def main() -> None:
    if len(sys.argv) > 1:
        target = layout_target = Path(sys.argv[1]).expanduser()
    else:
        target, layout_target = scan_models.model_dir(), scan_models.layout_dir()
    scan_models.fetch(target, layout_target)
    for folder, models in ((target, scan_models.MODELS), (layout_target, scan_models.LAYOUT)):
        for m in models:
            print(f"{m.name}: {m.size} bytes, SHA-256 checked, in {folder}")


if __name__ == "__main__":
    main()
