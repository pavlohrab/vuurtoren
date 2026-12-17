"""Text, cleanup and review flags from the words ML Kit read on the phone (``scan_text``)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from vuurtoren_nlp.models import OcrTextRequest, ScanPage, ScanWord
from vuurtoren_nlp.scan_text import page_text, run_text_ocr, scan_words


def word(
    text: str,
    conf: float | None = 0.95,
    block: int = 0,
    line: int = 0,
    x: float = 0.1,
    y: float = 0.1,
) -> ScanWord:
    return ScanWord(text=text, conf=conf, x=x, y=y, w=0.1, h=0.02, block=block, line=line)


def page(n: int, words: list[ScanWord], width: int = 1000, height: int = 1400) -> ScanPage:
    return ScanPage(n=n, width=width, height=height, words=words)


def test_page_text_rebuilds_lines_and_blocks() -> None:
    p = page(
        1,
        [
            word("Het", line=0),
            word("huis", line=0),
            word("is", line=1),
            word("groot.", line=1),
            word("Nieuw", block=1, line=0),
        ],
    )
    assert page_text(scan_words(p)) == "Het huis\nis groot.\n\nNieuw"


def test_confidence_maps_to_the_review_scale() -> None:
    ws = scan_words(page(1, [word("huis", conf=0.42), word("tuin", conf=None)]))
    assert [w.conf for w in ws] == [42.0, 100.0]


def test_run_text_ocr_cleans_hyphenation_and_page_numbers() -> None:
    out = run_text_ocr(
        [
            page(
                1,
                [
                    word("Het", line=0),
                    word("woor-", line=0),
                    word("den", line=1),
                    word("boek.", line=1),
                    word("12", block=1),
                ],
            )
        ],
        "nl",
        review=False,
    )
    assert out == {"text": "Het woorden boek.", "confidence": 0.95, "pages": 1}


def test_review_pages_carry_size_and_no_image() -> None:
    out = run_text_ocr([page(1, [word("huis")], width=1000, height=1400)], "nl", review=True)
    assert out["review"]["pages"] == [  # type: ignore[index]
        {"n": 1, "confidence": 0.95, "image": "", "width": 1000, "height": 1400}
    ]


def test_low_confidence_word_is_flagged_low() -> None:
    out = run_text_ocr([page(1, [word("Het"), word("huis", conf=0.3)])], "nl", review=True)
    flags = out["review"]["flags"]  # type: ignore[index]
    assert [(f["word"], f["reason"], f["conf"]) for f in flags] == [("huis", "low", 0.3)]


def test_unknown_confidence_is_never_low() -> None:
    out = run_text_ocr([page(1, [word("Het"), word("huis", conf=None)])], "nl", review=True)
    assert out["review"]["flags"] == []  # type: ignore[index]


def test_blank_page_among_pages() -> None:
    out = run_text_ocr(
        [page(1, [word("Het"), word("huis.")]), page(2, []), page(3, [word("Tuin.")])],
        "nl",
        review=True,
    )
    assert out["pages"] == 3
    assert "Het huis." in str(out["text"]) and "Tuin." in str(out["text"])
    assert [p["confidence"] for p in out["review"]["pages"]] == [0.95, 0.0, 0.95]  # type: ignore[index]


def test_pages_are_read_in_page_order() -> None:
    out = run_text_ocr([page(2, [word("Twee.")]), page(1, [word("Een.")])], "nl", review=False)
    text = str(out["text"])
    assert text.index("Een.") < text.index("Twee.")


def test_repeated_page_numbers_are_refused() -> None:
    with pytest.raises(ValidationError):
        OcrTextRequest(pages=[page(1, []), page(1, [])])


def test_more_than_30_pages_are_refused() -> None:
    with pytest.raises(ValidationError):
        OcrTextRequest(pages=[page(n, []) for n in range(1, 32)])
