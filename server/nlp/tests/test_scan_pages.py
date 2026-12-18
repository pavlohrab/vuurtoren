"""A scan's pages into one text with title, paragraphs and flags (``scan_pages``)."""

from __future__ import annotations

import pytest
from scan_helpers import dictionary, line, page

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
