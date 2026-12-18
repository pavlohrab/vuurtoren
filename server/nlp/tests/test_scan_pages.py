"""A scan's pages into one text with title, paragraphs and flags (``scan_pages``)."""

from __future__ import annotations

import pytest
from scan_helpers import PAGE_H, PAGE_W, dictionary, line, page, region

from vuurtoren_nlp.models import OcrResult, ScanPage, ScanWord
from vuurtoren_nlp.scan_dutch import Thresholds
from vuurtoren_nlp.scan_pages import run_scan_pages

TH = Thresholds(repair=0.50, low=0.40, number=0.50)

WORDS = {
    "titel", "van", "het", "stuk", "eerste", "alinea", "met", "een", "paar", "woorden", "over",
    "huis", "en", "de", "tuin", "buren", "tweede", "stad", "waar", "wij", "wonen", "sinds",
    "vorig", "jaar", "plezier", "verhaal", "man", "die", "naar", "is", "gekomen", "komen", "in",
    "ik", "wil", "schrijven",
}  # fmt: skip


def lines(texts: list[str], y: float, *, block: int, conf: float = 0.9) -> list[list[ScanWord]]:
    return [line(t, 100, y + 45 * i, block=block, line=i, conf=conf) for i, t in enumerate(texts)]


FIRST = ["Eerste alinea met een paar", "woorden over het huis en", "de tuin van de buren."]
SECOND = ["Tweede alinea over de stad", "waar wij wonen sinds vorig", "jaar met plezier."]
BODY_TEXT = (
    "Eerste alinea met een paar woorden over het huis en de tuin van de buren.\n\n"
    "Tweede alinea over de stad waar wij wonen sinds vorig jaar met plezier."
)


def run(*pages: ScanPage, review: bool = False) -> dict[str, object]:
    out = run_scan_pages(list(pages), "nl", review, TH)
    OcrResult.model_validate(out)
    return out


def test_blocks_become_paragraphs_with_the_title_first(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    title = line("Titel van het stuk", 100, 300, block=0, line=0, h=60, cw=30)
    out = run(page(title, *lines(FIRST, 450, block=1), *lines(SECOND, 650, block=2)))
    assert out["text"] == "Titel van het stuk\n\n" + BODY_TEXT
    assert out["title"] == "Titel van het stuk"
    assert OcrResult.model_validate(out).title == "Titel van het stuk"


def test_running_heads_and_page_numbers_are_gone(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    pages = [
        page(
            line("Filosofie Magazine 2", 100, 60, block=0, line=0),
            *lines(body, 150, block=1),
            line(number, 300, 2700, block=2, line=0),
            n=n,
        )
        for n, body, number in ((1, FIRST, "12"), (2, SECOND, "13"))
    ]
    out = run(*pages)
    assert out["text"] == BODY_TEXT


def test_a_paragraph_runs_on_across_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    one = page(*lines(["Het verhaal van de man die naar", "huis is ge"], 500, block=0), n=1)
    two = page(*lines(["komen in de stad waar wij", "wonen sinds vorig jaar."], 150, block=0), n=2)
    out = run(one, two)
    assert out["text"] == (
        "Het verhaal van de man die naar huis is gekomen in de stad waar wij wonen sinds "
        "vorig jaar."
    )


def test_flags_point_into_the_text(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(page(line("Ik wil sehrijven.", 100, 500, block=0, line=0, conf=0.45)), review=True)
    flags = out["review"]["flags"]  # type: ignore[index]
    assert len(flags) == 1
    f = flags[0]
    assert out["text"][f["start"] : f["end"]] == f["word"] == "sehrijven"  # type: ignore[index]
    assert f["reason"] == "unknown"
    assert f["suggestions"][0] == "schrijven"
    assert f["conf"] == 0.45
    assert f["box"]["page"] == 1
    # the box of "sehrijven." (10 characters of 15 px), 7 characters in from x 100
    assert f["box"]["x"] == pytest.approx((100 + 7 * 15) / 2000)
    assert f["box"]["w"] == pytest.approx(10 * 15 / 2000)
    assert f["box"]["y"] == pytest.approx(500 / 2800)


def test_no_title_no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(page(*lines(FIRST, 450, block=0)))
    assert "title" not in out


def test_review_pages_have_no_image(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    p = ScanPage(n=1, width=1000, height=1400, words=line("huis", 100, 500, block=0, line=0))
    out = run(p, review=True)
    assert out["review"]["pages"] == [  # type: ignore[index]
        {"n": 1, "confidence": 0.9, "image": "", "width": 1000, "height": 1400}
    ]


def test_an_empty_page_among_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(
        page(*lines(FIRST, 450, block=0), n=1),
        page(n=2),
        page(*lines(SECOND, 450, block=0), n=3),
        review=True,
    )
    assert out["pages"] == 3
    assert out["text"] == BODY_TEXT
    assert [p["confidence"] for p in out["review"]["pages"]] == [0.9, 0.0, 0.9]  # type: ignore[index]
    assert out["confidence"] == 0.9


def across_pages(end: str, start: str) -> str:
    """The text of a paragraph that runs on from one page (ending in ``end``) to the next."""
    one = page(*lines(["Het verhaal van de man die naar", end], 500, block=0), n=1)
    two = page(*lines([start, "wonen sinds vorig jaar."], 150, block=0), n=2)
    return str(run(one, two)["text"])


JOIN_WORDS = WORDS | {"deur", "huisdeur"}


@pytest.mark.parametrize(
    ("end", "start", "want"),
    [
        # punctuation at the break: two words, not one
        ("het huis,", "deur van de stad waar wij", "het huis, deur van"),
        ("het huis", "(deur) van de stad waar wij", "het huis (deur) van"),
        # punctuation around the joined word stays around it
        ("het (huis", "deur), van de stad waar wij", "het (huisdeur), van"),
    ],
)
def test_the_join_across_pages_keeps_punctuation_outside_the_word(
    monkeypatch: pytest.MonkeyPatch, end: str, start: str, want: str
) -> None:
    dictionary(monkeypatch, JOIN_WORDS)
    assert want in across_pages(end, start)


FRAGMENT_WORDS = WORDS | {"gemeend", "gemeentebestuur", "verhalen"}


def test_halves_across_pages_are_joined_before_the_repairs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # alone, "gemeent" is one letter from "gemeend"; joined it is "gemeentebestuur"
    dictionary(monkeypatch, FRAGMENT_WORDS)
    text = across_pages("het gemeent", "ebestuur van de stad waar wij")
    assert "het gemeentebestuur van de stad" in text


def test_halves_across_columns_are_joined_before_the_repairs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dictionary(monkeypatch, FRAGMENT_WORDS)
    left = lines(["Het verhaal van de man die naar", "huis is gekomen met gemeent"], 500, block=0)
    right = [
        line(t, 1100, 500 + 45 * i, block=1, line=i)
        for i, t in enumerate(["ebestuur van de stad waar wij", "wonen sinds vorig jaar."])
    ]
    out = run(page(*left, *right))
    assert out["text"] == (
        "Het verhaal van de man die naar huis is gekomen met gemeentebestuur van de stad waar "
        "wij wonen sinds vorig jaar."
    )


def test_a_word_broken_after_its_stem_is_joined(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, FRAGMENT_WORDS)
    text = across_pages("de verha", "len van de stad waar wij")
    assert "de verhalen van de stad" in text


def test_both_halves_keep_their_flags(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, FRAGMENT_WORDS | {"schrijven"})
    one = page(
        line("Het verhaal van sehrijven die naar", 100, 500, block=0, line=0, conf=0.45),
        line("het gemeent", 100, 545, block=0, line=1),
        n=1,
    )
    two = page(
        line("ebestuur van de stad waar wij", 100, 150, block=0, line=0),
        line("wonen sinds sehrijven jaar.", 100, 195, block=0, line=1, conf=0.45),
        n=2,
    )
    out = run(one, two, review=True)
    flags = out["review"]["flags"]  # type: ignore[index]
    assert [f["word"] for f in flags] == ["sehrijven", "sehrijven"]
    assert [f["box"]["page"] for f in flags] == [1, 2]
    assert "het gemeentebestuur van" in str(out["text"])


def test_a_flagged_word_with_a_zero_height_box_gets_a_box(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(
        page(line("Ik wil sehrijven.", 100, 500, block=0, line=0, conf=0.45, h=0)), review=True
    )
    flags = out["review"]["flags"]  # type: ignore[index]
    assert [f["word"] for f in flags] == ["sehrijven"]
    assert flags[0]["box"]["h"] == 0


# Blocks, left-out blocks and the outline


def u16(text: str) -> bytes:
    return text.encode("utf-16-le")


def at16(text: str, start: int) -> str:
    """``text`` from UTF-16 offset ``start`` on (``String.slice`` in the app)."""
    return u16(text)[2 * start :].decode("utf-16-le")


FIRST_TEXT, SECOND_TEXT = BODY_TEXT.split("\n\n")


def test_header_footer_and_page_number_are_left_out_with_their_reason(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dictionary(monkeypatch, WORDS)
    one = page(
        line("Filosofie Magazine", 100, 60, block=0, line=0, region=0),
        *lines(FIRST, 150, block=1),
        line("Uitgeverij De Toren", 100, 1500, block=2, line=0, region=1),
        regions=[region("header", 90, 50, 500, 100), region("footer", 90, 1490, 500, 1540)],
        n=1,
    )
    two = page(
        *lines(SECOND, 150, block=0),
        line("13", 300, 2700, block=1, line=0, region=0),
        regions=[region("number", 290, 2690, 340, 2740)],
        n=2,
    )
    out = run(one, two)
    assert out["text"] == BODY_TEXT
    left = [{k: v for k, v in b.items() if k != "box"} for b in out["left_out"]]  # type: ignore[union-attr]
    assert left == [
        {"page": 1, "reason": "header", "text": "Filosofie Magazine", "at": 0},
        {"page": 1, "reason": "footer", "text": "Uitgeverij De Toren", "at": len(FIRST_TEXT)},
        {"page": 2, "reason": "number", "text": "13", "at": len(BODY_TEXT)},
    ]
    box = out["left_out"][0]["box"]  # type: ignore[index]
    assert box["page"] == 1
    assert box["x"] == pytest.approx(100 / PAGE_W)
    assert box["y"] == pytest.approx(60 / PAGE_H)
    assert box["w"] == pytest.approx(len("Filosofie Magazine") * 15 / PAGE_W)
    assert box["h"] == pytest.approx(30 / PAGE_H)


def test_without_regions_the_rules_furniture_is_left_out(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(
        page(
            line("Filosofie Magazine 2", 100, 60, block=0, line=0),
            *lines(FIRST, 150, block=1),
            line("12", 300, 2700, block=2, line=0),
        )
    )
    assert out["text"] == FIRST_TEXT
    assert [(b["reason"], b["text"], b["at"]) for b in out["left_out"]] == [  # type: ignore[index]
        ("head", "Filosofie Magazine 2", 0),
        ("head", "12", len(FIRST_TEXT)),
    ]
    assert out["outline"] == []
    assert out["blocks"] == [{"page": 1, "kind": "para", "text": FIRST_TEXT, "offset": 0}]


def test_captions_stay_in_the_text_and_are_marked(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    out = run(
        page(
            *lines(FIRST, 150, block=0),
            line("Het huis en de tuin", 100, 600, block=1, line=0, region=0),
            line("Over de tuin van het huis", 100, 900, block=2, line=0, region=1),
            regions=[
                region("figure_title", 90, 590, 700, 640),
                region("aside_text", 90, 890, 800, 940),
            ],
        )
    )
    assert out["text"] == FIRST_TEXT + "\n\nHet huis en de tuin\n\nOver de tuin van het huis"
    assert out["left_out"] == []
    caption = len(FIRST_TEXT) + 2
    aside = caption + len("Het huis en de tuin") + 2
    para = {"page": 1, "kind": "para"}
    assert out["blocks"] == [
        {**para, "text": FIRST_TEXT, "offset": 0},
        {**para, "text": "Het huis en de tuin", "offset": caption, "mark": "caption"},
        {**para, "text": "Over de tuin van het huis", "offset": aside, "mark": "aside"},
    ]


def outline_page(first: list[str]) -> ScanPage:
    return page(
        line("Titel van het stuk", 100, 100, block=0, line=0, region=0),
        *lines(first, 200, block=1),
        line("Over de stad", 100, 400, block=2, line=0, region=1),
        *lines(SECOND, 445, block=3),
        regions=[
            region("doc_title", 90, 90, 600, 140),
            region("paragraph_title", 90, 390, 500, 440),
        ],
    )


def test_title_and_headings_become_the_outline(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    # a character above U+FFFF before the heading: two UTF-16 code units, one in Python
    first = [*FIRST[:-1], "de tuin van de buren. \U0001f3e0"]
    out = run(outline_page(first))
    text = str(out["text"])
    assert text.startswith("Titel van het stuk\n\n")
    heading = len(u16(text[: text.index("Over de stad")])) // 2
    assert heading == text.index("Over de stad") + 1
    assert out["outline"] == [
        {"level": 1, "text": "Titel van het stuk", "char": 0},
        {"level": 2, "text": "Over de stad", "char": heading},
    ]
    assert out["title"] == "Titel van het stuk"
    assert OcrResult.model_validate(out).outline is not None


def test_blocks_point_into_the_text(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, WORDS)
    first = [*FIRST[:-1], "de tuin van de buren. \U0001f3e0"]
    out = run(
        outline_page(first),
        page(*lines(["Eerste alinea met een paar woorden."], 500, block=0), n=2),
    )
    blocks = out["blocks"]
    assert [(b["page"], b["kind"]) for b in blocks] == [  # type: ignore[union-attr]
        (1, "title"), (1, "para"), (1, "heading"), (1, "para"), (2, "para")
    ]  # fmt: skip
    for b in blocks:  # type: ignore[union-attr]
        assert at16(str(out["text"]), b["offset"]).startswith(b["text"])
    assert "\U0001f3e0" in blocks[1]["text"]  # type: ignore[index]


def test_a_block_that_runs_on_belongs_to_the_page_it_starts_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dictionary(monkeypatch, WORDS)
    one = page(*lines(["Het verhaal van de man die naar", "huis is ge"], 500, block=0), n=1)
    two = page(
        *lines(["komen in de stad waar wij", "wonen sinds vorig jaar."], 150, block=0),
        line("13", 300, 2700, block=1, line=0, region=0),
        regions=[region("number", 290, 2690, 340, 2740)],
        n=2,
    )
    out = run(one, two)
    assert [(b["page"], b["offset"]) for b in out["blocks"]] == [(1, 0)]  # type: ignore[union-attr]
    assert [(b["page"], b["at"]) for b in out["left_out"]] == [(2, len(str(out["text"])))]  # type: ignore[union-attr]
