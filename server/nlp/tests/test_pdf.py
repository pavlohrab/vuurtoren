import io

from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas

from vuurtoren_nlp.app import app

client = TestClient(app)


Line = str | tuple[str, float, bool]
"""A line of text, or ``(text, font size, bold)``."""


def make_pdf(
    pages: list[list[Line]],
    title: str = "Testdocument",
    bookmarks: list[tuple[int, int, str]] = (),
) -> bytes:
    """Build a small text PDF; each page is a list of lines drawn top to bottom.

    ``bookmarks`` are ``(page index, depth, title)`` in outline order.
    """
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    c.setTitle(title)
    for i, lines in enumerate(pages):
        for n, (page, depth, name) in enumerate(bookmarks):
            if page == i:
                c.bookmarkPage(f"b{n}")
                c.addOutlineEntry(name, f"b{n}", level=depth)
        y = 800
        for line in lines:
            text, size, bold = (line, 12, False) if isinstance(line, str) else line
            c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
            c.drawString(50, y, text)
            y -= size + 4
        c.showPage()
    c.save()
    return buf.getvalue()


def post_pdf(data: bytes, name: str = "a.pdf"):
    return client.post("/extract/pdf", files={"file": (name, data, "application/pdf")})


def test_extract_text_pdf_cleans_and_joins_pages() -> None:
    pdf = make_pdf(
        [
            [
                "Journal of Dutch 2019",
                "Het was een mooie dag in de woor-",
                "den van de dichter.",
                "1",
            ],
            ["Journal of Dutch 2019", "De tweede pagina begint hier.", "2"],
        ]
    )
    r = post_pdf(pdf)
    assert r.status_code == 200
    body = r.json()
    assert body["pages"] == 2
    assert body["needs_ocr"] is False
    assert body["title"] == "Testdocument"
    assert "woorden van de dichter." in body["text"]
    assert "Journal of Dutch" not in body["text"]  # running header removed
    assert "De tweede pagina begint hier." in body["text"]


def test_pdf_answer_carries_an_outline_only_with_a_text_layer() -> None:
    r = post_pdf(make_pdf([["De eerste pagina begint hier en gaat daarna rustig verder. " * 4]]))
    assert r.status_code == 200
    assert r.json()["needs_ocr"] is False
    assert isinstance(r.json()["outline"], list)
    scanned = post_pdf(make_pdf([[""]]))
    assert scanned.json()["needs_ocr"] is True
    assert "outline" not in scanned.json()


def test_image_only_pdf_needs_ocr() -> None:
    r = post_pdf(make_pdf([[""], [""]]))
    assert r.status_code == 200
    body = r.json()
    assert body["needs_ocr"] is True
    assert body["pages"] == 2
    assert body["text"] == ""


def test_not_a_pdf_is_415() -> None:
    r = post_pdf(b"hello world, definitely not a pdf")
    assert r.status_code == 415
    assert "detail" in r.json()


def test_corrupt_pdf_is_422() -> None:
    r = post_pdf(b"%PDF-1.4\nthis is garbage")
    assert r.status_code == 422


def test_empty_upload_400() -> None:
    assert post_pdf(b"").status_code == 400


def test_too_large_upload_413(monkeypatch) -> None:
    from vuurtoren_nlp.routes import imports as app_module

    async def small_limit(file, limit=1024):
        from vuurtoren_nlp.errors import read_upload

        return await read_upload(file, limit)

    monkeypatch.setattr(app_module, "read_upload", small_limit)
    assert post_pdf(b"%PDF-" + b"0" * 2048).status_code == 413


def test_thumbnail_of_first_pdf_page_is_a_4_5_webp() -> None:
    from PIL import Image

    pdf = make_pdf([["Hoofdstuk 1", "Een korte tekst."], ["Tweede pagina"]])
    r = client.post("/thumbnail", files={"file": ("a.pdf", pdf, "application/pdf")})
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/webp"
    img = Image.open(io.BytesIO(r.content))
    assert img.format == "WEBP"
    assert img.size == (600, 750)


def test_thumbnail_of_a_photo_and_of_junk() -> None:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (1200, 800), (200, 120, 40)).save(buf, "JPEG")
    r = client.post("/thumbnail", files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")})
    assert r.status_code == 200
    assert Image.open(io.BytesIO(r.content)).size == (600, 750)
    bad = client.post("/thumbnail", files={"file": ("x.bin", b"not an image", "text/plain")})
    assert bad.status_code == 415


# --------------------------------------------------------------------------- per-page decision

DUTCH = [
    "Het was een mooie dag in de stad en wij gingen samen naar de markt.",
    "Daar kochten we brood, kaas en groente voor het weekend bij de bakker.",
]
GARBLED = [
    "Gh nrhu rqvhq ylqw khw qlhw ohxn gdw kh zhhu ylhw zhhn vfkrro nhuhq rqghu",
    "Pdduwhq zrrqw lq hhq nohlqh vwdg pdduw gh zhhn hq ylhw gdw khw orrsw",
]


def test_text_layer_judgement() -> None:
    from vuurtoren_nlp.pdf import text_layer_ok

    assert text_layer_ok(" ".join(DUTCH))
    assert not text_layer_ok(" ".join(GARBLED))  # a broken font encoding
    assert not text_layer_ok("12")  # (almost) nothing
    assert text_layer_ok("Hoofdstuk drie: Amsterdam, Utrecht en Rotterdam in 2019")  # too short


def test_pages_without_a_usable_text_layer_are_ocrd(monkeypatch) -> None:
    import vuurtoren_nlp.pdf as pdf_module
    from vuurtoren_nlp.pdf import iter_pdf_pages

    data = make_pdf([DUTCH, [""], GARBLED])
    pages = list(iter_pdf_pages(data, dpi=36))
    assert isinstance(pages[0][0], str) and pages[0][1] is None
    assert pages[1][0] is None and pages[1][1] is not None  # rendered for OCR
    assert pages[2][0] is None and pages[2][1] is not None
    previews = list(iter_pdf_pages(data, dpi=36, preview_side=200))
    assert previews[0][0] is not None and max(previews[0][1].size) <= 201

    monkeypatch.setattr(pdf_module, "_ocr_installed", lambda: True)
    assert post_pdf(make_pdf([DUTCH, GARBLED])).json()["needs_ocr"] is True
    assert post_pdf(make_pdf([DUTCH, DUTCH])).json()["needs_ocr"] is False
    # Without an OCR engine only a scan asks for OCR; a mixed PDF keeps its text layer.
    monkeypatch.setattr(pdf_module, "_ocr_installed", lambda: False)
    assert post_pdf(make_pdf([DUTCH, GARBLED])).json()["needs_ocr"] is False


def test_ocr_of_a_mixed_pdf_keeps_the_text_layer(monkeypatch) -> None:
    import vuurtoren_nlp.ocr as ocr
    from vuurtoren_nlp import scan_read
    from vuurtoren_nlp.ocr import PageRows

    # The route without the scan engine; with it, see test_ocr.py's scan route tests.
    monkeypatch.setattr(scan_read.RapidReader, "available", lambda self: False)
    monkeypatch.setattr(ocr, "ensure_engine", lambda lang: "rapidocr-nl")
    seen = []

    def fake_recognize(img, code, clean=True):
        seen.append(img.size)
        data = {
            "text": ["Gescande", "pagina."],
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

    monkeypatch.setattr(ocr, "recognize", fake_recognize)
    r = client.post(
        "/ocr?review=true",
        files={"file": ("m.pdf", make_pdf([DUTCH, [""]]), "application/pdf")},
    )
    body = r.json()
    assert r.status_code == 200 and len(seen) == 1  # only the empty page was recognised
    assert "mooie dag" in body["text"] and "Gescande pagina." in body["text"]
    assert body["confidence"] == 0.85 and body["pages"] == 2
    assert [p["n"] for p in body["review"]["pages"]] == [1, 2]
    assert body["review"]["pages"][0]["confidence"] == 1.0


# --------------------------------------------------------------------------- outline

STORY = [
    "Het was een mooie dag in de stad en wij gingen samen naar de markt.",
    "Daar kochten we brood, kaas en groente voor het weekend bij de bakker.",
]


def at(text: str, char: int) -> str:
    """The text from a UTF-16 offset on."""
    return text.encode("utf-16-le")[char * 2 :].decode("utf-16-le")


def test_pdf_bookmarks_become_the_outline() -> None:
    pdf = make_pdf(
        [["Hoofdstuk 1", *STORY], ["De trein", "Één trein reed naar Utrecht en wij zaten erin."]],
        bookmarks=[(0, 0, "Hoofdstuk 1"), (1, 1, "De trein")],
    )
    body = post_pdf(pdf).json()
    text, outline = body["text"], body["outline"]
    assert [(o["level"], o["text"]) for o in outline] == [(1, "Hoofdstuk 1"), (2, "De trein")]
    for o in outline:
        assert at(text, o["char"]).startswith(o["text"] + "\n\n")
        assert o["char"] == 0 or at(text, o["char"] - 2).startswith("\n\n")


def test_pdf_outline_char_counts_utf16() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    text, outline = pdf_outline([(0, "Twee", None)], "Een 😀 lach.\n\nTwee")
    assert outline == [{"level": 1, "text": "Twee", "char": len("Een 😀 lach.") + 1 + 2}]
    assert at(text, outline[0]["char"]) == "Twee"


def test_pdf_outline_levels_are_clamped_and_matched_in_order() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    text = "Deel\n\nA\n\nDeel\n\nB\n\nArtikel 20 tekst"
    toc = [(0, "deel", None), (5, "Deel", None), (1, "Artikel 2", None)]
    new, outline = pdf_outline(toc, text)
    assert new == text
    assert [(o["level"], o["char"]) for o in outline] == [(1, 0), (3, 9)]


def test_a_heading_glued_to_its_paragraph_is_split_off() -> None:
    line = "Artikel 2. Rechtshandelingen Een minderjarige is bekwaam rechtshandelingen te"
    lines = [line, "verrichten, voor zover hij handelt met toestemming van zijn vertegenwoordiger."]
    plain = post_pdf(make_pdf([lines])).json()
    body = post_pdf(make_pdf([lines], bookmarks=[(0, 0, "Artikel 2.  Rechtshandelingen")])).json()
    assert body["text"].split() == plain["text"].split()
    assert body["text"].startswith("Artikel 2. Rechtshandelingen\n\nEen minderjarige")
    assert body["outline"] == [{"level": 1, "text": "Artikel 2. Rechtshandelingen", "char": 0}]


def test_pdf_bookmark_missing_from_the_text_is_left_out() -> None:
    pdf = make_pdf(
        [["Hoofdstuk 1", *STORY]],
        bookmarks=[(0, 0, "Voorwoord"), (0, 0, "Hoofdstuk 1")],
    )
    body = post_pdf(pdf).json()
    assert [o["text"] for o in body["outline"]] == ["Hoofdstuk 1"]


def test_pdf_body_text_gives_no_outline() -> None:
    pdf = make_pdf([["Hoofdstuk 1", *STORY]])
    body = post_pdf(pdf).json()
    assert body["outline"] == []
    assert "Hoofdstuk 1" in body["text"]


def test_pdf_with_unreadable_bookmarks_keeps_its_text(monkeypatch) -> None:
    import pypdfium2 as pdfium

    pdf = make_pdf([["Hoofdstuk 1", *STORY]], bookmarks=[(0, 0, "Hoofdstuk 1")])
    plain = post_pdf(make_pdf([["Hoofdstuk 1", *STORY]])).json()

    def broken(self, *a, **k):
        raise pdfium.PdfiumError("bad outline")

    monkeypatch.setattr(pdfium.PdfDocument, "get_toc", broken)
    body = post_pdf(pdf).json()
    assert body["text"] == plain["text"]
    assert body["outline"] == []


def test_pdf_outline_ignores_punctuation_and_spacing() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    cases = [
        ("Artikel 2", "Artikel 2. Rechten Een kind", "Artikel 2.", "Rechten Een kind"),
        ("Artikel 2.", "Artikel 2 Een kind mag dat", "Artikel 2", "Een kind mag dat"),
        ("1. Algemeen", "1.Algemeen Dit hoofdstuk gaat", "1.Algemeen", "Dit hoofdstuk gaat"),
        ("Artikel  3   Slot", "Artikel 3 Slot De wet geldt", "Artikel 3 Slot", "De wet geldt"),
    ]
    for title, para, head, rest in cases:
        text, outline = pdf_outline([(0, title, None)], "Voor.\n\n" + para)
        assert text == f"Voor.\n\n{head}\n\n{rest}", title
        assert outline == [{"level": 1, "text": head, "char": 7}], title


def test_pdf_outline_number_does_not_match_a_longer_number() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    text = "Artikel 20 De wet.\n\nArtikelen 2 tot 5."
    assert pdf_outline([(0, "Artikel 2", None)], text) == (text, [])


TRAIN = [
    "De trein reed langzaam door het vlakke land naar de grote stad Utrecht.",
    "Wij zaten bij het raam en keken naar de koeien in de wei.",
]


def test_pdf_bookmarks_skip_a_printed_contents_list() -> None:
    contents = [
        "Hoofdstuk 1 De markt, bladzijde 2.",
        "Hoofdstuk 2 De trein, bladzijde 3.",
        "Dit boek vertelt over een dag in de stad en over de reis naar huis.",
    ]
    pages = [contents, ["Hoofdstuk 1 De markt", *STORY], ["Hoofdstuk 2 De trein", *TRAIN]]
    plain = post_pdf(make_pdf(pages)).json()["text"]
    bookmarks = [(1, 0, "Hoofdstuk 1 De markt"), (2, 0, "Hoofdstuk 2 De trein")]
    body = post_pdf(make_pdf(pages, bookmarks=bookmarks)).json()
    assert body["text"] == plain  # the contents list is not split
    chars = [plain.index("Hoofdstuk 1 De markt\n\n"), plain.index("Hoofdstuk 2 De trein\n\n")]
    assert [o["char"] for o in body["outline"]] == chars


def body(lines: list[str], size: float = 11) -> list[Line]:
    return [(line, size, False) for line in lines]


def test_pdf_without_bookmarks_uses_larger_type() -> None:
    body_ = post_pdf(make_pdf([[("De trein naar Amsterdam", 20, False), *body(STORY)]])).json()
    assert [(o["level"], o["text"]) for o in body_["outline"]] == [(2, "De trein naar Amsterdam")]
    assert body_["text"].startswith("De trein naar Amsterdam\n\nHet was een mooie dag")


def test_bold_body_size_line_is_a_heading() -> None:
    pages = [[*body(TRAIN), ("Op de markt", 11, True), *body(STORY)]]
    body_ = post_pdf(make_pdf(pages)).json()
    char = body_["text"].index("Op de markt\n\n")
    assert body_["outline"] == [{"level": 2, "text": "Op de markt", "char": char}]


def test_a_long_bold_sentence_is_not_a_heading() -> None:
    line = "Op een dag gingen wij met de hele familie naar de markt in de stad"
    assert len(line.split()) == 15
    body_ = post_pdf(make_pdf([[(line, 11, True), *body(STORY)]])).json()
    assert body_["outline"] == []


def test_bookmarks_win_over_type_size() -> None:
    pages = [[("Hoofdstuk 1", 11, False), *body(STORY), ("De trein", 20, False), *body(TRAIN)]]
    body_ = post_pdf(make_pdf(pages, bookmarks=[(0, 0, "Hoofdstuk 1")])).json()
    assert [(o["level"], o["text"]) for o in body_["outline"]] == [(1, "Hoofdstuk 1")]


def test_a_bold_running_head_is_not_a_heading() -> None:
    pages = [
        [("De markt", 11, True), *body(STORY)],
        [("De markt", 11, True), *body([*TRAIN, "De markt was vol met mensen uit het dorp."])],
    ]
    body_ = post_pdf(make_pdf(pages)).json()
    assert body_["outline"] == []
    assert "De markt was vol" in body_["text"]


def test_type_size_counts_the_text_matrix() -> None:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(595, 842))
    y = 800
    for line, scale in [("De trein naar Amsterdam", 20), *((s, 11) for s in STORY)]:
        t = c.beginText()
        t.setFont("Helvetica", 1)  # the size is in the text matrix, as in many real PDFs
        t.setTextTransform(scale, 0, 0, scale, 50, y)
        t.textOut(line)
        c.drawText(t)
        y -= scale + 4
    c.showPage()
    c.save()
    body_ = post_pdf(buf.getvalue()).json()
    assert [(o["level"], o["text"]) for o in body_["outline"]] == [(2, "De trein naar Amsterdam")]


def test_a_heading_on_two_lines_is_one_heading() -> None:
    head = [
        ("Artikel 39. Gegevens ten behoeve van statistiek, monitoring en", 11, True),
        ("evaluatie", 11, True),
    ]
    body_ = post_pdf(make_pdf([[*head, *body(STORY)]])).json()
    title = "Artikel 39. Gegevens ten behoeve van statistiek, monitoring en evaluatie"
    assert [o["text"] for o in body_["outline"]] == [title]
    assert body_["text"].startswith(title + "\n\nHet was een mooie dag")


def test_body_text_set_large_is_not_a_heading() -> None:
    intro = [
        "Als de stichter van het klooster in het jaar",
        "1104 op deze plek gaat wonen, wijdt hij die aan de dienst van God"
        " en aan de zorg voor de armen.",
        "Ze is dat nog steeds.",
    ]
    pages = [[*((line, 14, False) for line in intro), *body(STORY * 3)]]
    assert post_pdf(make_pdf(pages)).json()["outline"] == []


def test_a_type_outline_failure_keeps_the_text(monkeypatch) -> None:
    from vuurtoren_nlp import pdf as pdf_mod

    pages = [[("De trein naar Amsterdam", 20, False), *body(STORY)]]
    plain = post_pdf(make_pdf([[("De trein naar Amsterdam", 11, False), *body(STORY)]])).json()

    def broken(*a, **k):
        raise ValueError("bad character")

    monkeypatch.setattr(pdf_mod, "_page_lines", broken)
    body_ = post_pdf(make_pdf(pages)).json()
    assert body_["text"] == plain["text"]
    assert "outline" not in body_  # not sent, so the app guesses


def test_type_headings_are_matched_on_their_own_page() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    text = "Een zin.\n\nDe markt Op zaterdag is het druk.\n\nDe markt"
    # page 0 is paragraphs 0-1, page 1 starts at paragraph 2
    assert pdf_outline([(1, "De markt", 0)], text, [0, 2], on_page=True)[1] == [
        {"level": 2, "text": "De markt", "char": len("Een zin.\n\n")}
    ]
    text = "Een zin.\n\nNog een zin.\n\nIets anders.\n\nDe markt"
    assert pdf_outline([(1, "De markt", 0)], text, [0, 2], on_page=True) == (text, [])
    assert pdf_outline([(1, "De markt", 0)], text, [0, 2])[1] != []
    # the first paragraph of the next page may end the page's own paragraph, so it counts
    text = "Een zin.\n\nNog een zin.\n\nDe markt"
    assert pdf_outline([(1, "De markt", 0)], text, [0, 2], on_page=True)[1] != []


# A law page: an article heading on its own line, then a numbered first member. The cleanup
# joins the heading into the paragraph around it (the line after it does not start in
# uppercase), as it does with most articles of a real law.
LAW = [
    "Het college stelt de hoogte van de boete vast bij een besluit dat het aan",
    "de inburgeringsplichtige toezendt binnen de termijn die daarvoor geldt.",
    "Artikel 5. Ontheffing",
    "1. Onze Minister verleent op aanvraag ontheffing van de plicht aan wie",
    "aantoonbaar niet in staat is om de examens van de inburgering te halen.",
]


def test_a_bookmark_joined_into_a_paragraph_is_split_off() -> None:
    plain = post_pdf(make_pdf([LAW])).json()["text"]
    assert "toezendt binnen de termijn die daarvoor geldt. Artikel 5. Ontheffing 1." in plain
    body_ = post_pdf(make_pdf([LAW], bookmarks=[(0, 0, "Artikel 5. Ontheffing")])).json()
    assert body_["text"].split() == plain.split()
    assert "daarvoor geldt.\n\nArtikel 5. Ontheffing\n\n1. Onze Minister" in body_["text"]
    char = len(body_["text"].split("Artikel 5. Ontheffing\n\n")[0])
    assert body_["outline"] == [{"level": 1, "text": "Artikel 5. Ontheffing", "char": char}]


def test_a_bookmark_title_inside_a_line_is_not_matched() -> None:
    lines = [
        "Het college stelt de hoogte van de boete vast zoals in artikel 5. Ontheffing",
        "van de plicht staat, bij een besluit dat het aan de inburgeringsplichtige toezendt.",
    ]
    plain = post_pdf(make_pdf([lines])).json()["text"]
    body_ = post_pdf(make_pdf([lines], bookmarks=[(0, 0, "Artikel 5. Ontheffing")])).json()
    assert body_["text"] == plain
    assert body_["outline"] == []


def test_a_type_heading_joined_into_a_paragraph_is_split_off() -> None:
    pages = [[*body(LAW[:2]), (LAW[2], 11, True), *body(LAW[3:])]]
    plain = post_pdf(make_pdf([LAW])).json()["text"]
    body_ = post_pdf(make_pdf(pages)).json()
    assert body_["text"].split() == plain.split()
    assert "daarvoor geldt.\n\nArtikel 5. Ontheffing\n\n1. Onze Minister" in body_["text"]
    assert [o["text"] for o in body_["outline"]] == ["Artikel 5. Ontheffing"]


def test_a_bookmark_failure_keeps_the_text(monkeypatch) -> None:
    from vuurtoren_nlp import pdf as pdf_mod

    pages = [["Hoofdstuk 1", *STORY]]
    plain = post_pdf(make_pdf(pages)).json()

    def broken(*a, **k):
        raise ValueError("bad title")

    monkeypatch.setattr(pdf_mod, "pdf_outline", broken)
    body_ = post_pdf(make_pdf(pages, bookmarks=[(0, 0, "Hoofdstuk 1")])).json()
    assert body_["text"] == plain["text"]
    assert "outline" not in body_


def test_a_scan_gets_no_outline_pass(monkeypatch) -> None:
    from vuurtoren_nlp import pdf as pdf_mod

    def called(*a, **k):
        raise AssertionError("outline computed for a scan")

    monkeypatch.setattr(pdf_mod, "type_outline", called)
    monkeypatch.setattr(pdf_mod, "_read_toc", called)
    body_ = post_pdf(make_pdf([[""], [""]])).json()
    assert body_["needs_ocr"] is True
    assert "outline" not in body_


# A bookmark whose title is also the start of a cross-reference line before it on its page.
CROSS_REF = [
    "Artikel 4. Melding",
    "De aanvrager meldt zich bij de gemeente zoals bedoeld in",
    "artikel 5, eerste lid, en wacht daarna op een besluit van het college.",
    "Artikel 5",
    "1. Het college kan ontheffing verlenen van de plicht in dit hoofdstuk genoemd.",
]


def test_a_bookmark_at_the_start_of_a_running_line_is_not_matched() -> None:
    plain = post_pdf(make_pdf([CROSS_REF])).json()["text"]
    body_ = post_pdf(make_pdf([CROSS_REF], bookmarks=[(0, 0, "Artikel 5")])).json()
    text = body_["text"]
    assert text.split() == plain.split()
    assert "zoals bedoeld in artikel 5, eerste lid, en wacht" in text
    char = len(text.split("Artikel 5\n\n1. Het college")[0])
    assert body_["outline"] == [{"level": 1, "text": "Artikel 5", "char": char}]


def test_a_type_heading_at_the_start_of_a_running_line_is_not_matched() -> None:
    lines = [
        "Wij liepen die ochtend samen door de stad en kwamen toen eindelijk bij",
        "de markt aan, waar het al heel druk was met mensen uit het hele land.",
        "Daar kochten we brood, kaas en groente voor het hele weekend bij de bakker.",
    ]
    after = "Op zaterdag staan er meer dan honderd kramen op het plein bij de oude kerk."
    plain = post_pdf(make_pdf([[*lines, "De markt", after]])).json()["text"]
    body_ = post_pdf(make_pdf([[*body(lines, 12), ("De markt", 12, True), after]])).json()
    text = body_["text"]
    assert text.split() == plain.split()
    assert "eindelijk bij de markt aan, waar" in text
    char = text.index("De markt\n\nOp zaterdag")
    assert body_["outline"] == [{"level": 2, "text": "De markt", "char": char}]


def test_a_title_glued_to_a_word_is_not_matched() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    cases = [
        ("De trein", "De trein-reis naar Amsterdam was lang en koud."),
        ("Artikel 2", "Artikel 2.Rechtshandelingen Een minderjarige is bekwaam."),
    ]
    for title, text in cases:
        new, outline = pdf_outline([(0, title, None)], text)
        assert new.split() == text.split(), title
        assert outline == [], title


def test_a_pdf_set_all_in_bold_gives_no_headings() -> None:
    lines = [
        "Wij liepen die ochtend samen door de stad en kwamen",
        "De markt was al heel druk met mensen uit het land.",
        "Daar kochten we brood, kaas en groente voor het weekend",
        "Toen gingen we naar huis, want het begon te regenen.",
    ]
    plain = post_pdf(make_pdf([lines])).json()["text"]
    body_ = post_pdf(make_pdf([[(ln, 12, True) for ln in lines]])).json()
    assert body_["outline"] == []
    assert body_["text"] == plain


def test_an_outline_over_its_time_budget_is_not_sent(monkeypatch) -> None:
    from vuurtoren_nlp import pdf as pdf_mod

    pages = [[("De trein naar Amsterdam", 20, False), *body(STORY)]]
    plain = post_pdf(make_pdf([[("De trein naar Amsterdam", 11, False), *body(STORY)]])).json()
    for bookmarks in ([], [(0, 0, "De trein naar Amsterdam")]):
        clock = iter([0.0])  # the pass starts at 0 s, every later reading is 6 s
        monkeypatch.setattr(pdf_mod, "_now", lambda clock=clock: next(clock, 6.0))
        body_ = post_pdf(make_pdf(pages, bookmarks=bookmarks)).json()
        assert body_["text"] == plain["text"], bookmarks
        assert "outline" not in body_, bookmarks


ART_5 = [
    "Artikel 5, eerste lid, is van overeenkomstige toepassing op de melding die",
    "de aanvrager doet bij het college van burgemeester en wethouders.",
    "Artikel 5",
    "1. Het college kan ontheffing verlenen van de plicht in dit hoofdstuk genoemd.",
]


def assert_heading(body_: dict, plain: str, title: str, before: str, after: str) -> None:
    """``title`` is the one heading after the outline's first ``before`` entries, standing
    between ``before`` text and ``after`` text as its own paragraph; no word changed."""
    text = body_["text"]
    assert text.split() == plain.split()
    assert f"{before}\n\n{title}\n\n{after}" in text
    char = utf16_len(text.split(f"{before}\n\n{title}\n\n")[0] + f"{before}\n\n")
    assert body_["outline"][-1] == {"level": 1, "text": title, "char": char}


def utf16_len(s: str) -> int:
    return len(s.encode("utf-16-le")) // 2


def test_a_bookmark_does_not_take_a_cross_reference_at_the_top_of_its_page() -> None:
    p1 = ["Artikel 4. Melding", "De aanvrager meldt zich bij de gemeente zoals het hoort."]
    plain = post_pdf(make_pdf([p1, ART_5])).json()["text"]
    marks = [(0, 0, "Artikel 4. Melding"), (1, 0, "Artikel 5")]
    body_ = post_pdf(make_pdf([p1, ART_5], bookmarks=marks)).json()
    assert "Artikel 5, eerste lid, is van" in body_["text"]
    assert_heading(body_, plain, "Artikel 5", "wethouders.", "1. Het college")


def test_a_bookmark_does_not_take_a_cross_reference_opening_a_paragraph() -> None:
    page = ["Artikel 4. Melding", "De aanvrager meldt zich bij de gemeente.", *ART_5]
    plain = post_pdf(make_pdf([page])).json()["text"]
    marks = [(0, 0, "Artikel 4. Melding"), (0, 0, "Artikel 5")]
    body_ = post_pdf(make_pdf([page], bookmarks=marks)).json()
    assert "Artikel 5, eerste lid, is van" in body_["text"]
    assert_heading(body_, plain, "Artikel 5", "wethouders.", "1. Het college")


def test_a_bookmark_does_not_take_a_sentence_opening_a_paragraph() -> None:
    page = [
        "Wij liepen die ochtend samen door de stad.",
        "De markt aan de kerk, waar het al heel druk was met mensen uit het hele",
        "land, lag daar op ons te wachten zoals iedere zaterdag.",
        "De markt",
        "Op zaterdag staan er meer dan honderd kramen op het plein bij de oude kerk.",
    ]
    plain = post_pdf(make_pdf([page])).json()["text"]
    body_ = post_pdf(make_pdf([page], bookmarks=[(0, 0, "De markt")])).json()
    assert "De markt aan de kerk, waar" in body_["text"]
    assert_heading(body_, plain, "De markt", "zaterdag.", "Op zaterdag")


def test_a_title_followed_by_a_comma_is_not_a_heading() -> None:
    from vuurtoren_nlp.pdf import pdf_outline

    text = "Artikel 5, Het college beslist binnen acht weken."
    assert pdf_outline([(0, "Artikel 5", None)], text) == (text, [])
