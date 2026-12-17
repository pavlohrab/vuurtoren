"""The scan engine's model files: where they are, and that a download is checked."""

from __future__ import annotations

import hashlib
import io
from pathlib import Path

import pytest

from vuurtoren_nlp import scan_models


def fake_models(monkeypatch: pytest.MonkeyPatch, blobs: dict[str, bytes]) -> None:
    """The pinned list holds ``blobs`` (name -> bytes) with their real checksums and sizes."""
    monkeypatch.setattr(
        scan_models,
        "MODELS",
        tuple(
            scan_models.Model(
                name, f"https://example.invalid/{name}", hashlib.sha256(b).hexdigest(), len(b)
            )
            for name, b in blobs.items()
        ),
    )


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
