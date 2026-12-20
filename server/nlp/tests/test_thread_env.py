"""Thread settings stay per engine: nothing changes ``OMP_THREAD_LIMIT`` for the whole process.

CTranslate2 on AMD CPUs runs its matrix products in oneDNN. With ``OMP_THREAD_LIMIT=1`` in the
process and more than one intra thread, oneDNN gives wrong English (29 of 49 sentences of the
Vuurtoren article on 0.4.4). Course OCR used to set that limit when the app loaded.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any

import pytest
from fastapi.testclient import TestClient
from test_course import tiff_pages, wait_done

import vuurtoren_nlp.routes.imports as app_module
from vuurtoren_nlp import rapid
from vuurtoren_nlp import translate as mt
from vuurtoren_nlp.app import app
from vuurtoren_nlp.course import CourseOcr


def _run(code: str, **env: str) -> str:
    base = {k: v for k, v in os.environ.items() if k != "OMP_THREAD_LIMIT"}
    out = subprocess.run(
        [sys.executable, "-c", code],
        env={**base, **env},
        capture_output=True,
        text=True,
        timeout=600,
    )
    assert out.returncode == 0, out.stderr[-2000:]
    return out.stdout.strip().splitlines()[-1]


def test_importing_the_app_leaves_omp_thread_limit_alone() -> None:
    code = (
        "import os\n"
        "import vuurtoren_nlp.app, vuurtoren_nlp.routes.imports, vuurtoren_nlp.sidecar\n"
        "print(repr(os.environ.get('OMP_THREAD_LIMIT')))\n"
    )
    # Six OCR workers, as on a 12-thread CPU, whatever this machine has.
    assert _run(code, VUURTOREN_OCR_WORKERS="6") == "None"


def test_course_ocr_leaves_omp_thread_limit_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OMP_THREAD_LIMIT", raising=False)
    CourseOcr(check=False, workers=6, cache_dir=False)
    assert "OMP_THREAD_LIMIT" not in os.environ


def test_each_ocr_worker_caps_its_own_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each worker thread gives its RapidOCR engine its share of the CPUs, one inter thread."""
    seen: list[int] = []

    def engine(img: Any, code: str) -> tuple[Any, ...]:
        seen.append(rapid.threads())
        return [{"text": "p", "x": 0, "y": 0, "w": 1, "h": 1}], [90.0]

    ocr = CourseOcr(engine, check=False, workers=3, cache_dir=False)
    monkeypatch.setattr(app_module, "_course_ocr", ocr)
    client = TestClient(app)
    r = client.post("/course/ocr", files={"file": ("b.tiff", tiff_pages(6), "image/tiff")})
    assert wait_done(client, r.json()["id"])["status"] == "done"
    assert seen == [ocr.engine_threads] * 6
    assert ocr.engine_threads == max(1, (os.cpu_count() or 2) // 3)


def test_rapid_engine_gets_the_thread_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    import threading

    pytest.importorskip("rapidocr")
    import rapidocr

    seen: list[dict[str, Any]] = []
    monkeypatch.setattr(rapidocr, "RapidOCR", lambda params: seen.append(params) or object())

    def worker() -> None:
        rapid.limit_threads(1)
        rapid._engine()

    t = threading.Thread(target=worker)
    t.start()
    t.join()
    assert seen[0]["EngineConfig.onnxruntime.intra_op_num_threads"] == 1
    assert seen[0]["EngineConfig.onnxruntime.inter_op_num_threads"] == 1


SENTENCES = [
    "Op deze toren werd in de oudheid hout verbrand (vandaar de naam 'vuurtoren') en het "
    "bouwwerk deed voornamelijk dienst als dagmerk: de opstijgende rook vergrootte de "
    "zichtbaarheid van het baken.",
    "Na een bestaan van ongeveer 1600 jaar is deze toren - die voorbeeld is geweest van alle "
    "andere - verdwenen.",
    "Ook havens of havengeulen hebben soms een of meer vuurtorens die de toegang aangeven en "
    "vaak een lichtlijn vormen.",
]

_TRANSLATE = """
import json, sys
from pathlib import Path
if sys.argv[2] == "app":
    import vuurtoren_nlp.app  # the server's own start-up
from vuurtoren_nlp.translate import MtEngine
e = MtEngine(Path(sys.argv[1]), intra_threads=4)
print(json.dumps(e.translate(json.loads(sys.argv[3]))))
"""


@pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES),
    reason="MT model not fetched (run scripts/fetch_mt_model.py)",
)
def test_translation_does_not_depend_on_omp_thread_limit() -> None:
    """oneDNN (``CT2_USE_MKL=0``, the AMD path) with 4 intra threads gives the same English with
    and without ``OMP_THREAD_LIMIT=1``, and after the app has loaded."""
    model, texts = str(mt.model_dir()), json.dumps(SENTENCES)
    env = {"CT2_USE_MKL": "0", "VUURTOREN_OCR_WORKERS": "6"}

    def translate(mode: str, **extra: str) -> list[str]:
        code = f"import sys; sys.argv = ['x', {model!r}, {mode!r}, {texts!r}]\n{_TRANSLATE}"
        return json.loads(_run(code, **env, **extra))

    plain = translate("plain")
    assert all(plain), plain
    assert translate("plain", OMP_THREAD_LIMIT="1") == plain
    assert translate("app") == plain


def test_translator_threads_stay_within_omp_thread_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    """Runs without the model: CTranslate2 never asks for more OpenMP threads than the limit."""
    monkeypatch.delenv("OMP_THREAD_LIMIT", raising=False)
    assert mt._intra_threads(4) == 4
    monkeypatch.setenv("OMP_THREAD_LIMIT", "1")
    assert mt._intra_threads(4) == 1
    monkeypatch.setenv("OMP_THREAD_LIMIT", "64")
    assert mt._intra_threads(4) == 4
