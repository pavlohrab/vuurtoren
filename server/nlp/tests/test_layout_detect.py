"""The page layout detector: the pure postprocess on synthetic outputs, the setting, /health,
and one run of the real model when its files are fetched."""

from __future__ import annotations

import importlib.util

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from vuurtoren_nlp import layout_detect, scan_models
from vuurtoren_nlp.app import app

# The CI job may run without the ocr extra: the overlap filter needs Shapely, the model ONNX
# Runtime.
needs_shapely = pytest.mark.skipif(
    importlib.util.find_spec("shapely") is None, reason="shapely (ocr extra) not installed"
)

LABELS = ["text", "paragraph_title", "image", "reference", "header"]
W, H = 1000, 2000


def row(label: str, score: float, x0: float, y0: float, x1: float, y1: float) -> list[float]:
    """A model output row: class, score, then the quad clockwise from the top left."""
    return [LABELS.index(label), score, x0, y0, x1, y0, x1, y1, x0, y1]


def run(rows: list[list[float]], roor: np.ndarray | None = None) -> list[layout_detect.Region]:
    n = len(rows)
    order = np.zeros((n, n), dtype=np.float32) if roor is None else roor
    return layout_detect.postprocess(
        np.array(rows, dtype=np.float32),
        np.arange(n),
        np.zeros((n, n), dtype=np.float32),
        order,
        LABELS,
        (W, H),
    )


@needs_shapely
def test_postprocess_keeps_scores_over_half_and_drops_overlaps() -> None:
    regions = run(
        [
            row("text", 0.9, 100, 100, 900, 500),
            # Inside the first box: the smaller of two boxes that overlap by more than 0.7 goes.
            row("text", 0.8, 120, 120, 880, 450),
            row("paragraph_title", 0.5, 100, 600, 900, 650),  # not over half
            row("paragraph_title", 0.7, 100, 700, 900, 760),
        ]
    )
    assert [(r.label, r.score) for r in regions] == [
        ("text", pytest.approx(0.9)),
        ("paragraph_title", pytest.approx(0.7)),
    ]
    first = regions[0]
    assert (first.x0, first.y0, first.x1, first.y1) == pytest.approx((0.1, 0.05, 0.9, 0.25))


@needs_shapely
def test_postprocess_follows_the_reading_order() -> None:
    roor = np.full((2, 2), -1.0, dtype=np.float32)
    roor[1, 0] = 5.0  # the second box comes before the first
    regions = run(
        [row("text", 0.9, 100, 1000, 900, 1400), row("paragraph_title", 0.8, 100, 100, 900, 160)],
        roor,
    )
    assert [r.label for r in regions] == ["paragraph_title", "text"]


@needs_shapely
def test_postprocess_drops_a_whole_page_image_and_tiny_and_reference_boxes() -> None:
    regions = run(
        [
            row("image", 0.9, 0, 0, 1000, 2000),
            row("text", 0.9, 100, 100, 900, 500),
            row("text", 0.9, 100, 600, 104, 900),  # under 6 pixels wide
            row("reference", 0.9, 100, 1000, 900, 1200),
        ]
    )
    assert [r.label for r in regions] == ["text"]


def test_postprocess_finds_nothing_without_boxes() -> None:
    assert run([]) == []


def test_the_labels_come_from_the_model_yaml(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("VUURTOREN_LAYOUT_MODELS", str(tmp_path))
    names = sorted(
        layout_detect.DROP | set(layout_detect.HEADING) | set(layout_detect.MARK) | {"text"}
    )
    (tmp_path / scan_models.LAYOUT_LABELS).write_text(
        "mode: paddle\nlabel_list:\n" + "".join(f"- {n}\n" for n in names)
    )
    assert layout_detect.read_labels() == names

    (tmp_path / scan_models.LAYOUT_LABELS).write_text("label_list:\n- text\n- doc_title\n")
    with pytest.raises(ValueError, match="footer"):
        layout_detect.read_labels()


@pytest.fixture
def ready(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    """A detector that could run: runtime installed, files fetched, no setting, no failed build."""
    monkeypatch.setattr(layout_detect, "_runtime_installed", lambda: True)
    monkeypatch.setattr(scan_models, "layout_present", lambda: True)
    monkeypatch.setattr(layout_detect, "_session", None)
    monkeypatch.setattr(layout_detect, "_labels", None)
    monkeypatch.setattr(layout_detect, "_build_error", None)
    monkeypatch.delenv("VUURTOREN_LAYOUT", raising=False)
    return monkeypatch


def test_rules_setting_switches_the_detector_off(ready) -> None:
    monkeypatch = ready
    assert layout_detect.available()
    monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    assert not layout_detect.available()


@pytest.mark.parametrize("value", ["Rules", " rules ", "RULES\n"])
def test_rules_setting_ignores_case_and_spaces(ready, value) -> None:
    ready.setenv("VUURTOREN_LAYOUT", value)
    assert not layout_detect.available()


def test_the_detector_needs_its_files(ready) -> None:
    ready.setattr(scan_models, "layout_present", lambda: False)
    assert not layout_detect.available()


def test_the_detector_needs_onnx_runtime(ready) -> None:
    ready.setattr(layout_detect, "_runtime_installed", lambda: False)
    assert not layout_detect.available()


def test_health_reports_the_detector(ready) -> None:
    monkeypatch = ready
    assert TestClient(app).get("/health").json()["layoutDetector"] is True
    monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    assert TestClient(app).get("/health").json()["layoutDetector"] is False


def test_a_failed_build_is_remembered_and_shown_without_its_text(ready) -> None:
    calls = []

    def broken() -> None:
        calls.append(1)
        raise RuntimeError("Load model failed\n/home/someone/models/PP-DocLayoutV4.onnx: bad")

    ready.setattr(layout_detect, "read_labels", lambda: ["text"])
    ready.setattr(layout_detect, "_new_session", broken)
    page = Image.new("RGB", (100, 140), "white")
    shown = "RuntimeError: the model could not be loaded"
    for _ in range(2):
        with pytest.raises(RuntimeError, match=shown):
            layout_detect.detect(page)
    assert len(calls) == 1
    assert layout_detect.layout_error() == shown
    assert not layout_detect.available()
    body = TestClient(app).get("/health").json()
    assert body["layoutDetector"] is False
    assert body["layoutDetectorError"] == shown
    assert "/home" not in str(body)


def _font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype("DejaVuSans.ttf", size)
    except OSError:
        return ImageFont.load_default(size)


@pytest.mark.skipif(
    importlib.util.find_spec("onnxruntime") is None or not scan_models.layout_present(),
    reason="layout detector not fetched or ONNX Runtime not installed",
)
def test_detect_finds_regions_on_a_synthetic_page() -> None:
    page = Image.new("RGB", (1240, 1754), "white")
    draw = ImageDraw.Draw(page)
    draw.text((120, 140), "Het oude huis", fill="black", font=_font(64))
    body = _font(28)
    words = ["de", "kat", "zat", "op", "de", "mat", "en", "keek", "naar", "buiten"]
    for p, top in enumerate((300, 800)):
        for i in range(12):
            line = " ".join(words[(i + p) % 5 :] + words[: (i + p) % 5])
            draw.text((120, top + i * 38), line, fill="black", font=body)

    regions = layout_detect.detect(page)

    assert regions
    assert all(0 <= r.x0 < r.x1 <= 1 and 0 <= r.y0 < r.y1 <= 1 for r in regions)
    assert all(r.score > 0.5 for r in regions)
    texts = [r for r in regions if r.label == "text"]
    assert len(texts) >= 2
    top = min(regions, key=lambda r: r.y0)
    assert top.label in layout_detect.HEADING
