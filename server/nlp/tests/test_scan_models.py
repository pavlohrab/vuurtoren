"""The scan engine's model files: where they are, and that a download is checked."""

from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path

import pytest

from vuurtoren_nlp import scan_models


def pinned(blobs: dict[str, bytes]) -> tuple[scan_models.Model, ...]:
    return tuple(
        scan_models.Model(
            name, f"https://example.invalid/{name}", hashlib.sha256(b).hexdigest(), len(b)
        )
        for name, b in blobs.items()
    )


def fake_models(
    monkeypatch: pytest.MonkeyPatch, blobs: dict[str, bytes], layout: dict[str, bytes] | None = None
) -> None:
    """The pinned lists hold ``blobs`` (the reader) and ``layout`` (the detector), name -> bytes,
    with their real checksums and sizes."""
    monkeypatch.setattr(scan_models, "MODELS", pinned(blobs))
    monkeypatch.setattr(scan_models, "LAYOUT", pinned(layout or {}))


def test_the_folder_can_be_set(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    assert scan_models.model_dir() == tmp_path


def test_missing_files_are_not_present(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    fake_models(monkeypatch, {"det.onnx": b"det", "rec.onnx": b"rec"})
    (tmp_path / "det.onnx").write_bytes(b"det")
    assert not scan_models.present()
    (tmp_path / "rec.onnx").write_bytes(b"rec")
    assert scan_models.present()


def test_a_file_of_the_wrong_size_is_not_present(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    fake_models(monkeypatch, {"det.onnx": b"det"})
    (tmp_path / "det.onnx").write_bytes(b"de")
    assert not scan_models.present()


def test_fetch_checks_the_checksum(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake_models(monkeypatch, {"det.onnx": b"det", "rec.onnx": b"rec"})
    served = {"det.onnx": b"det", "rec.onnx": b"bad"}
    monkeypatch.setattr(scan_models, "_open", lambda url: io.BytesIO(served[url.rsplit("/", 1)[1]]))
    with pytest.raises(RuntimeError, match="rec.onnx"):
        scan_models.fetch(tmp_path)
    assert not (tmp_path / "rec.onnx").exists()
    assert not list(tmp_path.glob("*.part"))


def test_fetch_puts_the_files_in_place(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake_models(monkeypatch, {"det.onnx": b"det", "rec.onnx": b"rec"})
    monkeypatch.setattr(
        scan_models, "_open", lambda url: io.BytesIO(url.rsplit("/", 1)[1][:3].encode())
    )
    scan_models.fetch(tmp_path)
    assert (tmp_path / "det.onnx").read_bytes() == b"det"
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    assert scan_models.present()


def test_the_pinned_models_are_v5_mobile_det_and_latin_rec() -> None:
    names = [m.name for m in scan_models.MODELS]
    assert names == ["ch_PP-OCRv5_det_mobile.onnx", "latin_PP-OCRv5_rec_mobile.onnx"]
    assert all(len(m.sha256) == 64 and m.size > 1_000_000 for m in scan_models.MODELS)


def test_layout_model_is_pinned() -> None:
    names = [m.name for m in scan_models.LAYOUT]
    assert names == [scan_models.LAYOUT_ONNX, scan_models.LAYOUT_LABELS]
    assert scan_models.LAYOUT_ONNX.endswith(".onnx")
    for m in scan_models.LAYOUT:
        assert m.url.startswith("https://")
        assert re.fullmatch(r"[0-9a-f]{64}", m.sha256)
        assert m.size > 0
    assert scan_models.LAYOUT[0].size > 100_000_000


def test_layout_present_needs_both_files_at_their_size(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.delenv("VUURTOREN_LAYOUT_MODELS", raising=False)
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    fake_models(monkeypatch, {"det.onnx": b"det"}, {"layout.onnx": b"layout", "labels": b"lab"})
    assert scan_models.layout_dir() == tmp_path
    (tmp_path / "layout.onnx").write_bytes(b"layout")
    assert not scan_models.layout_present()
    (tmp_path / "labels").write_bytes(b"la")
    assert not scan_models.layout_present()
    (tmp_path / "labels").write_bytes(b"lab")
    assert scan_models.layout_present()
    assert not scan_models.present()  # the reader's files are a separate question


def test_the_layout_folder_can_be_set_on_its_own(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path / "scan"))
    monkeypatch.setenv("VUURTOREN_LAYOUT_MODELS", str(tmp_path / "layout"))
    assert scan_models.model_dir() == tmp_path / "scan"
    assert scan_models.layout_dir() == tmp_path / "layout"


def test_fetch_gets_the_detector_too(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fake_models(monkeypatch, {"det.onnx": b"det"}, {"lay.onnx": b"lay", "lab": b"lab"})
    monkeypatch.setattr(
        scan_models, "_open", lambda url: io.BytesIO(url.rsplit("/", 1)[1][:3].encode())
    )
    scan_models.fetch(tmp_path / "scan", tmp_path / "layout")
    assert (tmp_path / "scan" / "det.onnx").read_bytes() == b"det"
    assert (tmp_path / "layout" / "lay.onnx").read_bytes() == b"lay"
    assert not (tmp_path / "scan" / "lay.onnx").exists()
    scan_models.fetch(tmp_path / "both")
    assert sorted(f.name for f in (tmp_path / "both").iterdir()) == ["det.onnx", "lab", "lay.onnx"]
