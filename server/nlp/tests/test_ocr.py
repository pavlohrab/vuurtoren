import base64
import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
from scan_helpers import PAGE_H, PAGE_W, dictionary
from scan_helpers import line as scan_line
from test_pdf import DUTCH, make_pdf

from vuurtoren_nlp import layout_detect, rapid, scan_models, scan_read
from vuurtoren_nlp import ocr as ocr_module
from vuurtoren_nlp.app import app
from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.ocr import PageRows, words_to_text
from vuurtoren_nlp.straighten import skew_angle

client = TestClient(app)
HAS_RAPIDOCR = rapid.available()


def png_bytes(size=(200, 100), color="white") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


def test_words_to_text_groups_lines_blocks_and_skips_non_words() -> None:
    data = {
        "text": ["", "Hallo", "wereld", "Tweede", "kolom", "x"],
        "conf": [-1, 90, 80, 70, 60, -1],
        "block_num": [1, 1, 1, 2, 2, 2],
        "par_num": [0, 1, 1, 1, 1, 1],
        "line_num": [0, 1, 1, 1, 2, 2],
    }
    text, confs = words_to_text(data)
    assert text == "Hallo wereld\n\nTweede\nkolom"
    assert confs == [90, 80, 70, 60]


def test_missing_rapidocr_returns_503(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(rapid, "available", lambda: False)
    r = client.post("/ocr", files={"file": ("a.png", png_bytes(), "image/png")})
    assert r.status_code == 503
    assert "vuurtoren-nlp[ocr]" in r.json()["detail"]


def test_ocr_reads_dutch_only_422() -> None:
    for lang in ("xx", "uk", "de"):
        r = client.post(f"/ocr?lang={lang}", files={"file": ("a.png", png_bytes(), "image/png")})
        assert r.status_code == 422


@pytest.mark.skipif(not HAS_RAPIDOCR, reason="rapidocr not installed")
def test_not_an_image_415() -> None:
    r = client.post("/ocr", files={"file": ("a.txt", b"plain text", "text/plain")})
    assert r.status_code == 415


def _text_image(lines: list[str]) -> bytes:
    font = ImageFont.load_default(size=42)
    img = Image.new("RGB", (1400, 120 * len(lines) + 40), "white")
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        draw.text((40, 30 + i * 110), line, fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.skipif(not HAS_RAPIDOCR, reason="rapidocr not installed")
def test_ocr_png_integration() -> None:
    r = client.post(
        "/ocr?lang=nl",
        files={
            "file": (
                "a.png",
                _text_image(["Het huis is groot", "De fiets staat buiten"]),
                "image/png",
            )
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["pages"] == 1
    assert "huis" in body["text"].lower()
    assert 0 < body["confidence"] <= 1


@pytest.mark.skipif(not HAS_RAPIDOCR, reason="rapidocr not installed")
def test_ocr_scanned_pdf_integration() -> None:
    img = Image.open(io.BytesIO(_text_image(["Dit is een scan"])))
    buf = io.BytesIO()
    img.save(buf, format="PDF")
    r = client.post("/ocr", files={"file": ("scan.pdf", buf.getvalue(), "application/pdf")})
    assert r.status_code == 200
    assert "scan" in r.json()["text"].lower()


# --------------------------------------------------------------------------- the scan route


class FakeScanReader:
    """Reads every photo as a title line and two paragraphs, and keeps the photos it saw."""

    name = "fake"
    thresholds = scan_read.RAPID

    def __init__(self) -> None:
        self.seen: list[tuple[tuple[int, int], object]] = []
        self.photos: list[Image.Image] = []

    def available(self) -> bool:
        return True

    def missing(self) -> str:
        return ""

    def read_page(self, photo: Image.Image, hint: object, regions: object = ()) -> list[ScanWord]:
        self.seen.append((photo.size, hint))
        self.photos.append(photo.copy())
        title = scan_line("Titel van het stuk", 100, 300, block=0, line=0, h=60, cw=30)
        body = [
            scan_line(t, 100, 450 + 45 * i, block=1, line=i + 1)
            for i, t in enumerate(["Het huis is groot en de", "tuin van de buren is mooi."])
        ]
        return [w for ln in (title, *body) for w in ln]


@pytest.fixture
def fake_scan(monkeypatch: pytest.MonkeyPatch) -> FakeScanReader:
    monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    # The scan route is for servers with the detector (the rules stand in for it here).
    monkeypatch.setattr(layout_detect, "ready", lambda: True)
    monkeypatch.setattr(rapid, "available", lambda: True)
    fake = FakeScanReader()
    monkeypatch.setattr(scan_read, "reader", lambda: fake)

    def no_old_route(*_a: object, **_k: object) -> None:
        raise AssertionError("read through the old route")

    monkeypatch.setattr(ocr_module, "recognize", no_old_route)
    dictionary(
        monkeypatch,
        {"titel", "van", "het", "stuk", "huis", "is", "groot", "en", "de", "tuin", "buren", "mooi"},
    )
    return fake


SCAN_TEXT = "Titel van het stuk\n\nHet huis is groot en de tuin van de buren is mooi."


def test_ocr_image_uses_the_scan_route_when_the_engine_is_there(fake_scan) -> None:
    r = client.post(
        "/ocr?review=true", files={"file": ("a.png", png_bytes((PAGE_W, PAGE_H)), "image/png")}
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert [(size, hint) for size, hint in fake_scan.seen] == [((PAGE_W, PAGE_H), None)]
    assert body["text"] == SCAN_TEXT
    assert body["title"] == "Titel van het stuk"
    assert body["outline"] == [{"level": 1, "text": "Titel van het stuk", "char": 0}]
    assert [b["kind"] for b in body["blocks"]] == ["title", "para"]
    assert body["left_out"] == []
    assert body["pages"] == 1 and body["confidence"] == 0.9
    page = body["review"]["pages"][0]
    # The check screen of /ocr shows the page the server read (a photo on the computer).
    assert page["n"] == 1 and page["image"].startswith("data:image/webp;base64,")


def test_ocr_without_the_scan_engine_answers_as_before(monkeypatch: pytest.MonkeyPatch) -> None:
    class Missing(FakeScanReader):
        def available(self) -> bool:
            return False

    monkeypatch.setattr(rapid, "available", lambda: True)
    monkeypatch.setattr(scan_read, "reader", Missing)

    def old_route(img: Image.Image, code: str, clean: bool = True) -> PageRows:
        data = {
            "text": ["Hallo", "wereld"],
            "conf": [90, 80],
            "block_num": [1, 1],
            "par_num": [1, 1],
            "line_num": [1, 1],
            "left": [0, 50],
            "top": [0, 0],
            "width": [40, 40],
            "height": [10, 10],
        }
        return PageRows(data, img.width, img.height, img)

    monkeypatch.setattr(ocr_module, "recognize", old_route)
    r = client.post("/ocr", files={"file": ("a.png", png_bytes(), "image/png")})
    assert r.status_code == 200
    assert r.json() == {"text": "Hallo wereld", "confidence": 0.85, "pages": 1}


def _old_route(img: Image.Image, code: str, clean: bool = True) -> PageRows:
    """The engine read through the old ``/ocr`` path: two words on one line."""
    data = {
        "text": ["Hallo", "wereld"],
        "conf": [90, 80],
        "block_num": [1, 1],
        "par_num": [1, 1],
        "line_num": [1, 1],
        "left": [0, 50],
        "top": [0, 0],
        "width": [40, 40],
        "height": [10, 10],
    }
    return PageRows(data, img.width, img.height, img)


def _broken_session() -> None:
    raise RuntimeError("Load model failed\nprotobuf parsing failed")


@pytest.mark.parametrize("without", ["rules", "no files", "no runtime", "corrupt model"])
def test_ocr_without_the_layout_detector_reads_through_the_old_route(
    monkeypatch: pytest.MonkeyPatch, without: str
) -> None:
    """The scan route is for servers with the detector: without it ``/ocr`` reads as before."""
    monkeypatch.setattr(layout_detect, "_runtime_installed", lambda: without != "no runtime")
    monkeypatch.setattr(scan_models, "layout_present", lambda: without != "no files")
    monkeypatch.setattr(layout_detect, "_session", None)
    monkeypatch.setattr(layout_detect, "_labels", None)
    monkeypatch.setattr(layout_detect, "_build_error", None)
    monkeypatch.setattr(layout_detect, "read_labels", lambda: ["text"])
    monkeypatch.setattr(layout_detect, "_new_session", _broken_session)
    if without == "rules":
        monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    else:
        monkeypatch.delenv("VUURTOREN_LAYOUT", raising=False)
    monkeypatch.setattr(rapid, "available", lambda: True)
    fake = FakeScanReader()
    monkeypatch.setattr(scan_read, "reader", lambda: fake)
    monkeypatch.setattr(ocr_module, "recognize", _old_route)
    r = client.post("/ocr", files={"file": ("a.png", png_bytes(), "image/png")})
    assert r.status_code == 200, r.text
    assert r.json() == {"text": "Hallo wereld", "confidence": 0.85, "pages": 1}
    assert fake.seen == []


def test_a_scanned_pdf_keeps_its_page_pictures(fake_scan) -> None:
    pdf = make_pdf([[""], [""]])
    r = client.post("/ocr?review=true", files={"file": ("s.pdf", pdf, "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(fake_scan.seen) == 2
    assert body["text"] == SCAN_TEXT + "\n\n" + SCAN_TEXT
    pages = body["review"]["pages"]
    assert [p["n"] for p in pages] == [1, 2]
    assert all(p["image"].startswith("data:image/webp;base64,") for p in pages)
    assert [b["page"] for b in body["blocks"]] == [1, 1, 2, 2]


def test_a_mixed_pdf_joins_its_pages_in_order(fake_scan) -> None:
    pdf = make_pdf([DUTCH, [""], DUTCH])
    r = client.post("/ocr?review=true", files={"file": ("m.pdf", pdf, "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(fake_scan.seen) == 1  # only the page without a text layer
    layer = " ".join(DUTCH)
    assert body["text"] == f"{layer}\n\n{SCAN_TEXT}\n\n{layer}"
    start = len(layer) + 2
    assert body["outline"] == [{"level": 1, "text": "Titel van het stuk", "char": start}]
    assert [(b["page"], b["offset"]) for b in body["blocks"]] == [
        (2, start),
        (2, start + SCAN_TEXT.index("Het huis")),
    ]
    assert "title" not in body  # the text does not start with the scan
    assert [p["n"] for p in body["review"]["pages"]] == [1, 2, 3]
    assert [p["confidence"] for p in body["review"]["pages"]] == [1.0, 0.9, 1.0]
    assert all(p["image"].startswith("data:image/webp;base64,") for p in body["review"]["pages"])


def _skewed_png() -> bytes:
    pytest.importorskip("cv2")
    from test_straighten import text_page

    buf = io.BytesIO()
    text_page().rotate(3, expand=True, fillcolor="white").save(buf, format="PNG")
    return buf.getvalue()


def _skew(img: Image.Image) -> float:
    return abs(skew_angle(np.asarray(img.convert("L"))))


def test_a_skewed_photo_is_straightened_before_the_scan_route_reads_it(fake_scan) -> None:
    r = client.post("/ocr", files={"file": ("a.png", _skewed_png(), "image/png")})
    assert r.status_code == 200, r.text
    assert _skew(fake_scan.photos[0]) < 0.5


def test_ocr_page_straightens_a_photo_without_a_hint_only(
    fake_scan, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VUURTOREN_NLP_AUTH", "off")
    monkeypatch.delenv("VUURTOREN_NLP_TOKEN", raising=False)
    photo = _skewed_png()
    r = client.post("/ocr/page", files={"photo": ("p.png", photo, "image/png")}, data={"n": "1"})
    assert r.status_code == 200, r.text
    assert _skew(fake_scan.photos[0]) < 0.5
    # A scanner page comes with ML Kit's layout: it is read as the phone sent it.
    hint = ScanPage(n=1, width=10, height=10, words=[]).model_dump_json()
    r = client.post(
        "/ocr/page", files={"photo": ("p.png", photo, "image/png")}, data={"n": "1", "hint": hint}
    )
    assert r.status_code == 200, r.text
    assert _skew(fake_scan.photos[1]) > 2


def test_a_mixed_pdf_merges_the_text_layer_outline_and_the_scan_outline(fake_scan) -> None:
    story = ["Het was een mooie dag in de stad en wij gingen samen naar de markt.", *DUTCH]
    pdf = make_pdf([["Hoofdstuk 1", *story], [""]], bookmarks=[(0, 0, "Hoofdstuk 1")])
    r = client.post("/ocr", files={"file": ("m.pdf", pdf, "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    text = body["text"]
    assert text.startswith("Hoofdstuk 1\n\n") and text.endswith(SCAN_TEXT)
    scan = len(text) - len(SCAN_TEXT)  # ASCII: UTF-16 offsets are the same
    assert body["outline"] == [
        {"level": 1, "text": "Hoofdstuk 1", "char": 0},
        {"level": 1, "text": "Titel van het stuk", "char": scan},
    ]


def test_a_mixed_pdf_whose_text_layer_outline_is_unknown_sends_none(
    fake_scan, monkeypatch: pytest.MonkeyPatch
) -> None:
    import vuurtoren_nlp.pdf as pdf_module

    monkeypatch.setattr(pdf_module, "_outline", lambda pdf, text, *a: (text, None))
    r = client.post("/ocr", files={"file": ("m.pdf", make_pdf([DUTCH, [""]]), "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "outline" not in body
    assert body["text"].endswith(SCAN_TEXT) and body["blocks"]


def test_ocr_page_without_a_hint_answers_a_picture_of_the_page_it_read(
    fake_scan, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VUURTOREN_NLP_AUTH", "off")
    monkeypatch.delenv("VUURTOREN_NLP_TOKEN", raising=False)
    photo = png_bytes((PAGE_W, PAGE_H))
    r = client.post("/ocr/page", files={"photo": ("p.png", photo, "image/png")}, data={"n": "1"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["image"].startswith("data:image/webp;base64,")
    with Image.open(io.BytesIO(base64.b64decode(body["image"].split(",", 1)[1]))) as im:
        w, h = im.size
    assert abs(w / h - body["width"] / body["height"]) < 0.01
    hint = ScanPage(n=1, width=PAGE_W, height=PAGE_H, words=[]).model_dump_json()
    r = client.post(
        "/ocr/page", files={"photo": ("p.png", photo, "image/png")}, data={"n": "1", "hint": hint}
    )
    assert "image" not in r.json()


def test_a_text_layer_run_takes_only_its_own_pages_bookmarks(fake_scan) -> None:
    # Bookmarks on the scanned pages (1 and 3) name lines that the text layer of page 2 has.
    pdf = make_pdf(
        [[""], ["Hoofdstuk 1", *DUTCH, "Hoofdstuk 3", *DUTCH], [""]],
        bookmarks=[(0, 0, "Hoofdstuk 1"), (2, 0, "Hoofdstuk 3")],
    )
    r = client.post("/ocr", files={"file": ("m.pdf", pdf, "application/pdf")})
    assert r.status_code == 200, r.text
    texts = [o["text"] for o in r.json()["outline"]]
    assert texts == ["Titel van het stuk", "Titel van het stuk"]
