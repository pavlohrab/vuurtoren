"""``POST /ocr/page`` and ``POST /ocr/pages``: the photo is read, then dropped."""

from __future__ import annotations

import asyncio
import io
import json
import tempfile

import pytest
from fastapi import UploadFile
from fastapi.testclient import TestClient
from PIL import Image
from scan_helpers import line, page

from vuurtoren_nlp import scan_read
from vuurtoren_nlp.app import app
from vuurtoren_nlp.errors import take_photo
from vuurtoren_nlp.models import ScanPage, ScanWord


class Fake:
    """Reads the hint's words back, as if the engine read the same letters."""

    name = "fake"
    thresholds = scan_read.RAPID

    def available(self) -> bool:
        return True

    def missing(self) -> str:
        return ""

    def read_page(self, photo: Image.Image, hint: ScanPage | None) -> list[ScanWord]:
        return list(hint.words) if hint else []


@pytest.fixture(autouse=True)
def fake_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VUURTOREN_NLP_AUTH", "off")
    monkeypatch.delenv("VUURTOREN_NLP_TOKEN", raising=False)
    monkeypatch.setattr(scan_read, "reader", Fake)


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
    assert set(body) == {"n", "width", "height", "words"}
    assert len(json.dumps(body)) < 20_000


def test_a_scan_reads_into_one_text() -> None:
    client = TestClient(app)
    one = post_page(client, page(line("Het eerste blad.", 100, 400, block=0, line=0), n=1))
    two = post_page(client, page(line("Het tweede blad.", 100, 400, block=0, line=0), n=2))
    res = client.post("/ocr/pages", json={"pages": [one, two]})
    assert res.status_code == 200, res.text
    text = res.json()["text"]
    assert text.index("eerste") < text.index("tweede")
