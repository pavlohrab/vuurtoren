"""Reading order, furniture and paragraphs from the boxes of a scanned page (``scan_layout``)."""

from __future__ import annotations

from scan_helpers import PAGE_H, PAGE_W, line, page

from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.scan_layout import (
    Line,
    build_lines,
    chain_lines,
    mark_furniture,
    order_chains,
    words_of,
)

BODY = "woord woord woord woord woord"  # 29 cw = 435 px wide at cw 15


def lines_of(p: ScanPage) -> list[Line]:
    return build_lines(words_of(p))


def ordered(p: ScanPage) -> list[list[Line]]:
    return order_chains(chain_lines(lines_of(p)))


def column(x: float, y: float, n: int, *, block: int, text: str = BODY, step: float = 45):
    return [line(text, x, y + i * step, block=block, line=i) for i in range(n)]


def test_pieces_of_one_printed_line_are_one_line() -> None:
    p = page(
        line("Het huis", 100, 500, block=0, line=0),
        line("is groot.", 100 + 8 * 15 + 30, 500, block=0, line=1),
    )
    lines = lines_of(p)
    assert len(lines) == 1
    assert lines[0].text == "Het huis is groot."


def test_a_narrow_gutter_does_not_join_two_columns() -> None:
    left = column(100, 500, 6, block=0)
    right = column(100 + 435 + 1.2 * 30, 500, 6, block=1)
    lines = lines_of(page(*left, *right))
    assert len(lines) == 12
    assert all(len({w.block for w in ln.words}) == 1 for ln in lines)


def test_the_same_print_read_twice_keeps_the_surer_word() -> None:
    # "eind:" is 75 px wide; the second reading starts 30 px later: 45 px (60%) overlap
    p = page(
        line("eind:", 100, 500, block=0, line=0, conf=0.6),
        line("eind:", 130, 500, block=0, line=1, conf=0.9),
    )
    lines = lines_of(p)
    assert len(lines) == 1
    assert [(w.text, w.conf) for w in lines[0].words] == [("eind:", 0.9)]


def test_left_column_before_right_column() -> None:
    right = column(1100, 500, 8, block=0)
    left = column(100, 500, 8, block=1)
    chains = ordered(page(*right, *left))
    assert len(chains) == 2
    assert chains[0][0].x0 < 200 < 1000 < chains[1][0].x0


def test_short_blocks_beside_a_column_follow_it() -> None:
    # the page 5 case: ML Kit cut the right column into short blocks, the first one a little
    # higher than the left column's first line
    left = column(100, 200, 10, block=0)
    a = column(1100, 190, 1, block=1)
    b = column(1100, 370, 2, block=2)
    c = column(1100, 560, 1, block=3)
    chains = ordered(page(*left, *a, *b, *c))
    assert [len(ch) for ch in chains] == [10, 1, 2, 1]
    assert chains[0][0].x0 < 200
    assert [round(ch[0].y0) for ch in chains[1:]] == [190, 370, 560]


def test_a_heading_over_two_columns_comes_first() -> None:
    heading = line(" ".join(["breed"] * 10), 100, 100, block=0, line=0, h=45, cw=30)
    left = column(100, 200, 6, block=1)
    right = column(1100, 200, 6, block=2)
    chains = ordered(page(heading, *left, *right))
    assert [len(ch) for ch in chains] == [1, 6, 6]
    assert chains[0][0].text.startswith("breed")
    assert chains[1][0].x0 < 200 < 1000 < chains[2][0].x0


def furniture(p: ScanPage) -> dict[str, str]:
    chains = ordered(p)
    mark_furniture(chains, PAGE_W, PAGE_H, 30.0)
    return {ln.text: ln.furniture for ch in chains for ln in ch}


def test_running_head_and_page_number_are_furniture() -> None:
    head = line("Filosofie Magazine 2", 100, 60, block=0, line=0)  # top 4%, ends at 90 px
    body = column(100, 150, 8, block=1)  # two blank line heights under the head
    number = line("12", 300, 2700, block=2, line=0)  # bottom 4%
    marks = furniture(page(head, *body, number))
    assert marks["Filosofie Magazine 2"] == "head"
    assert marks["12"] == "head"
    assert marks[BODY] == ""
    # a body line at 6% from the top, with no blank line under it, is text
    first = line("Het begin van de tekst", 100, 0.06 * PAGE_H, block=1, line=0)
    rest = column(100, 0.06 * PAGE_H + 45, 6, block=0)
    marks = furniture(page(first, *rest))
    assert marks["Het begin van de tekst"] == ""


def test_address_block_and_code_are_furniture() -> None:
    address = [
        line("Postbus 12", 100, 1000, block=0, line=0),
        line("1234 AB Utrecht", 100, 1045, block=0, line=1),
        line("Nederland", 100, 1090, block=0, line=2),
    ]
    code = line("AB12#3456/78", 100, 2000, block=1, line=0)
    marks = furniture(page(*address, code))
    assert marks["Postbus 12"] == marks["1234 AB Utrecht"] == marks["Nederland"] == "address"
    assert marks["AB12#3456/78"] == "code"


def test_sideways_print_is_furniture() -> None:
    sideways = ScanWord(
        text="Achtergrond",
        conf=0.9,
        x=1800 / PAGE_W,
        y=1000 / PAGE_H,
        w=40 / PAGE_W,
        h=120 / PAGE_H,
        block=1,
        line=0,
    )
    marks = furniture(page(*column(100, 500, 6, block=0), [sideways]))
    assert marks["Achtergrond"] == "sideways"
