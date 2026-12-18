"""``POST /ocr/page`` and ``POST /ocr/pages``: the photo is read, then dropped."""

from __future__ import annotations

import asyncio
import io
import json
import os
import tempfile

import pytest
from fastapi import UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from scan_helpers import line, page

from vuurtoren_nlp import errors, layout_detect, rapid, scan_models, scan_read
from vuurtoren_nlp.app import app
from vuurtoren_nlp.errors import take_photo
from vuurtoren_nlp.models import ScanPage, ScanWord

REAL_READY = layout_detect.ready


class Fake:
    """Reads the hint's words back, as if the engine read the same letters."""

    name = "fake"
    thresholds = scan_read.RAPID

    def available(self) -> bool:
        return True

    def missing(self) -> str:
        return ""

    def read_page(
        self, photo: Image.Image, hint: ScanPage | None, regions: object = ()
    ) -> list[ScanWord]:
        return list(hint.words) if hint else []


@pytest.fixture(autouse=True)
def fake_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    monkeypatch.setenv("VUURTOREN_NLP_AUTH", "off")
    monkeypatch.delenv("VUURTOREN_NLP_TOKEN", raising=False)
    monkeypatch.setattr(scan_read, "reader", Fake)
    # Without a hint a photo is read only with the detector (the rules stand in for it here).
    monkeypatch.setattr(layout_detect, "ready", lambda: True)


def jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (200, 280), "white").save(buf, "JPEG", quality=90)
    return buf.getvalue()


def test_the_upload_is_closed_before_reading() -> None:
    spool = tempfile.SpooledTemporaryFile(max_size=1024)  # noqa: SIM115 (UploadFile closes it)
    spool.write(b"x" * (2 << 20))
    spool.seek(0)
    file = UploadFile(spool, filename="p.jpg")
    data = asyncio.run(take_photo(file))
    assert len(data) == 2 << 20
    assert file.file.closed


def post_page(client: TestClient, hint: ScanPage) -> dict:
    res = client.post(
        "/ocr/page",
        files={"photo": ("p.jpg", jpeg(), "image/jpeg")},
        data={"n": str(hint.n), "hint": hint.model_dump_json()},
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_page_answer_holds_no_image() -> None:
    body = post_page(TestClient(app), page(line("huis", 100, 100, block=0, line=0)))
    assert set(body) == {"n", "width", "height", "words", "engine", "regions", "layout"}
    assert len(json.dumps(body)) < 20_000


def test_a_scan_reads_into_one_text() -> None:
    client = TestClient(app)
    one = post_page(client, page(line("Het eerste blad.", 100, 400, block=0, line=0), n=1))
    two = post_page(client, page(line("Het tweede blad.", 100, 400, block=0, line=0), n=2))
    res = client.post("/ocr/pages", json={"pages": [one, two]})
    assert res.status_code == 200, res.text
    text = res.json()["text"]
    assert text.index("eerste") < text.index("tweede")


def test_scan_pages_send_their_outline_and_ocr_text_does_not() -> None:
    client = TestClient(app)
    one = post_page(client, page(line("Het eerste blad.", 100, 400, block=0, line=0), n=1))
    res = client.post("/ocr/pages", json={"pages": [one]})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["outline"] == []
    assert body["blocks"] == [{"page": 1, "kind": "para", "text": "Het eerste blad.", "offset": 0}]
    assert body["left_out"] == []
    res = client.post("/ocr/text", json={"pages": [one]})
    assert res.status_code == 200, res.text
    assert not {"outline", "blocks", "left_out"} & set(res.json())


def big_jpeg() -> bytes:
    """A photo of about 2.5 MB: past Starlette's 1 MB spool, under the upload limit."""
    side = 1400
    img = Image.frombytes("RGB", (side, side), os.urandom(side * side * 3))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=100)
    return buf.getvalue()


def test_a_big_photo_is_never_written_to_disk(monkeypatch: pytest.MonkeyPatch) -> None:
    def no_disk(*args: object, **kwargs: object) -> None:
        raise AssertionError("the photo went to a temporary file")

    monkeypatch.setattr(tempfile, "TemporaryFile", no_disk)
    monkeypatch.setattr(tempfile, "NamedTemporaryFile", no_disk)
    photo = big_jpeg()
    assert len(photo) > 2_500_000
    res = TestClient(app).post(
        "/ocr/page", files={"photo": ("p.jpg", photo, "image/jpeg")}, data={"n": "1"}
    )
    assert res.status_code == 200, res.text


def test_a_page_upload_past_the_limit_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(errors, "MAX_UPLOAD_BYTES", 1 << 20)
    res = TestClient(app).post(
        "/ocr/page", files={"photo": ("p.jpg", big_jpeg(), "image/jpeg")}, data={"n": "1"}
    )
    assert res.status_code == 413


def test_the_page_size_is_the_upright_photo() -> None:
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[0x0112] = 6  # stored on its side: turn 90 degrees clockwise to view
    Image.new("RGB", (200, 280), "white").save(buf, "JPEG", exif=exif)
    res = TestClient(app).post(
        "/ocr/page", files={"photo": ("p.jpg", buf.getvalue(), "image/jpeg")}, data={"n": "1"}
    )
    assert res.status_code == 200, res.text
    assert (res.json()["width"], res.json()["height"]) == (280, 200)


def _frames(fmt: str) -> bytes:
    """Two frames of different sizes: the first is the page, the second a preview or a later
    frame (a gain map in an Ultra HDR JPEG, a second scanned page, an animation)."""
    buf = io.BytesIO()
    first, second = Image.new("RGB", (200, 280), "white"), Image.new("RGB", (60, 40), "gray")
    if fmt in ("GIF", "WEBP"):
        second = Image.new("RGB", (200, 280), "gray")  # animation frames share the canvas size
    first.save(buf, fmt, save_all=True, append_images=[second])
    return buf.getvalue()


@pytest.mark.parametrize("fmt", ["MPO", "TIFF", "GIF", "WEBP"])
def test_a_photo_with_several_frames_is_read_from_its_first(fmt: str) -> None:
    """As ``/ocr`` does: a phone's JPEG with a second image (MPO) is one page."""
    data = _frames(fmt)
    with Image.open(io.BytesIO(data)) as im:
        assert getattr(im, "n_frames", 1) == 2
    res = TestClient(app).post(
        "/ocr/page", files={"photo": ("p", data, "application/octet-stream")}, data={"n": "1"}
    )
    assert res.status_code == 200, res.text
    assert (res.json()["width"], res.json()["height"]) == (200, 280)


@pytest.mark.parametrize("without", ["rules", "corrupt model"])
def test_a_photo_without_a_hint_needs_the_detector(
    monkeypatch: pytest.MonkeyPatch, without: str
) -> None:
    """Without the detector ``/ocr`` reads a computer's photo as before: ``/ocr/page`` sends it
    there with 503. A scanner page with its hint is still read."""
    monkeypatch.setattr(layout_detect, "ready", REAL_READY)
    monkeypatch.setattr(layout_detect, "_runtime_installed", lambda: True)
    monkeypatch.setattr(scan_models, "layout_present", lambda: True)
    monkeypatch.setattr(layout_detect, "_session", None)
    monkeypatch.setattr(layout_detect, "_labels", None)
    monkeypatch.setattr(layout_detect, "_build_error", None)
    monkeypatch.setattr(layout_detect, "read_labels", lambda: ["text"])

    def broken() -> None:
        raise RuntimeError("protobuf parsing failed")

    monkeypatch.setattr(layout_detect, "_new_session", broken)
    if without == "corrupt model":
        monkeypatch.delenv("VUURTOREN_LAYOUT", raising=False)
    client = TestClient(app)
    res = client.post(
        "/ocr/page", files={"photo": ("p.jpg", jpeg(), "image/jpeg")}, data={"n": "1"}
    )
    assert res.status_code == 503
    post_page(client, page(line("huis", 100, 100, block=0, line=0)))


def test_a_failed_read_closes_every_image(monkeypatch: pytest.MonkeyPatch) -> None:
    from vuurtoren_nlp.routes import imports

    made: list[Image.Image] = []

    def keep(fn):
        def wrapped(*a, **k):
            made.append(fn(*a, **k))
            return made[-1]

        return wrapped

    monkeypatch.setattr(imports.ImageOps, "exif_transpose", keep(imports.ImageOps.exif_transpose))
    monkeypatch.setattr(scan_read, "page_image", keep(scan_read.page_image))

    def fails(*_a: object) -> None:
        raise RuntimeError("engine broke")

    monkeypatch.setattr(scan_read, "read_photo", fails)
    with pytest.raises(RuntimeError, match="engine broke"):
        imports._read_page(jpeg(), 1, None)
    assert len(made) == 2
    for im in made:
        with pytest.raises(ValueError, match="closed"):
            im.getpixel((0, 0))


def test_pages_say_which_engine_read_them() -> None:
    body = post_page(TestClient(app), page(line("huis", 100, 100, block=0, line=0)))
    assert body["engine"] == Fake.name


def test_pages_another_engine_read_are_refused() -> None:
    """The repair and flag thresholds are the engine's: ML Kit's words would get the wrong ones."""
    client = TestClient(app)
    mlkit = page(line("Het eerste blad.", 100, 400, block=0, line=0)).model_dump()
    res = client.post("/ocr/pages", json={"pages": [mlkit]})
    assert res.status_code == 422
    other = post_page(client, page(line("Het eerste blad.", 100, 400, block=0, line=0)))
    res = client.post("/ocr/pages", json={"pages": [{**other, "engine": "mlkit"}]})
    assert res.status_code == 422


def test_health_says_whether_the_scan_engine_is_here(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    monkeypatch.setattr(scan_read, "reader", scan_read.RapidReader)
    monkeypatch.setattr(rapid, "available", lambda: True)
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    assert TestClient(app).get("/health").json()["scanEngine"] is False
    for m in scan_models.MODELS:
        (tmp_path / m.name).write_bytes(b"\0" * m.size)
    assert TestClient(app).get("/health").json()["scanEngine"] is True


def test_ocr_page_returns_regions_when_the_detector_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[int, int]] = []

    def detect(img: Image.Image) -> list[layout_detect.Region]:
        seen.append(img.size)
        return [layout_detect.Region("paragraph_title", 0.75, 0.1, 0.2, 0.6, 0.25)]

    monkeypatch.setattr(layout_detect, "available", lambda: True)
    monkeypatch.setattr(layout_detect, "detect", detect)
    body = post_page(TestClient(app), page(line("huis", 100, 100, block=0, line=0)))
    assert seen == [(200, 280)]
    assert body["layout"] == layout_detect.NAME
    [got] = body["regions"]
    assert got.pop("label") == "paragraph_title"
    assert got == pytest.approx({"score": 0.75, "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.05})
    assert body["engine"] == Fake.name


def test_ocr_page_without_the_detector_answers_as_before(monkeypatch: pytest.MonkeyPatch) -> None:
    def detect(img: Image.Image) -> list[layout_detect.Region]:
        raise AssertionError("the detector ran")

    monkeypatch.setattr(layout_detect, "detect", detect)
    hint = page(line("huis", 100, 100, block=0, line=0))
    body = post_page(TestClient(app), hint)
    assert body["regions"] == []
    assert body["layout"] is None
    assert [ScanWord.model_validate(w) for w in body["words"]] == hint.words
    assert all(w["region"] is None for w in body["words"])
    res = TestClient(app).post("/ocr/pages", json={"pages": [body]})
    assert res.status_code == 200, res.text
