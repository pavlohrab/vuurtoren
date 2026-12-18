"""Reading order, furniture and paragraphs from the boxes of a scanned page (``scan_layout``)."""

from __future__ import annotations

import ast
import inspect

from scan_helpers import PAGE_H, PAGE_W, line, page, region

from vuurtoren_nlp import layout_detect
from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.scan_layout import (
    REASONS,
    Line,
    LWord,
    build_lines,
    chain_lines,
    layout_page,
    mark_furniture,
    order_chains,
    split_paragraphs,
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


def test_a_letter_read_again_does_not_replace_its_word() -> None:
    # The engine read "Wij gingen" as one line and "n sarnen" as the next, the "n" being the
    # last letter of "gingen" again: half of the "n" lies in "gingen", a tenth of "gingen" in it.
    gingen = 100 + 4 * 15  # "Wij " then "gingen", 90 px wide
    p = page(
        line("Wij gingen", 100, 500, block=0, line=0, conf=0.62),
        line("n sarnen", gingen + 90 - 8, 500, block=0, line=1, conf=0.95),
    )
    lines = lines_of(p)
    assert len(lines) == 1
    assert lines[0].text == "Wij gingen sarnen"


def test_a_piece_of_a_word_ending_a_line_does_not_replace_the_word() -> None:
    # The mirror case: the engine read "Wij gi" as one line, the piece "gi" being the start of
    # "gingen", which opens the next line. The whole word stays, surer or not.
    gingen = 100 + 4 * 15
    p = page(
        line("Wij gi", 100, 500, block=0, line=0, conf=0.95),
        line("gingen sarnen", gingen, 500, block=0, line=1, conf=0.62),
    )
    lines = lines_of(p)
    assert len(lines) == 1
    assert lines[0].text == "Wij gingen sarnen"


def test_words_of_two_printed_rows_that_overlap_only_across_both_stay() -> None:
    # A chart: "1%" sits 18 px lower than "vakantieland" and 14 px into it. The pieces join into
    # one line, but two words that do not overlap by half in height are not one print.
    left = line("favoriete vakantieland", 100, 500, block=0, line=0)  # ends at x 430
    right = line("1%", 416, 518, block=1, line=0, cw=8)
    lines = lines_of(page(left, right))
    assert len(lines) == 1
    assert lines[0].text == "favoriete vakantieland 1%"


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


# B4-B6: paragraphs, title, headings, lists


def paras_of(*lines: list[ScanWord]) -> list[list[str]]:
    """The paragraphs of one column block, each as its line texts."""
    chain = sorted(lines_of(page(*lines)), key=lambda ln: ln.y0)
    return [[ln.text for ln in p.lines] for p in split_paragraphs(chain, 15.0)]


def test_a_wider_gap_starts_a_paragraph() -> None:
    ys = [500, 545, 590, 702.5, 747.5, 792.5]  # 2.5 line distances between the third and fourth
    paras = paras_of(*[line(BODY, 100, y, block=0, line=i) for i, y in enumerate(ys)])
    assert [len(p) for p in paras] == [3, 3]


def test_a_short_line_then_a_capital_starts_a_paragraph() -> None:
    for first, expected in (("Dat", [2, 2]), ("dat", [4])):
        paras = paras_of(
            line(BODY, 100, 500, block=0, line=0),
            line("woord woord.", 100, 545, block=0, line=1),
            line(f"{first} woord woord woord woord", 100, 590, block=0, line=2),
            line(BODY, 100, 635, block=0, line=3),
        )
        assert [len(p) for p in paras] == expected, first


def test_an_indented_line_starts_a_paragraph() -> None:
    lines = [line(BODY, 100, 500 + i * 45, block=0, line=i) for i in range(3)]
    lines.append(line("Woord woord woord woord woord", 130, 635, block=0, line=3))
    lines += [line(BODY, 100, 680 + i * 45, block=0, line=4 + i) for i in range(2)]
    assert [len(p) for p in paras_of(*lines)] == [3, 3]


def body_page(y: float, *, block: int, n: int = 6) -> list[list[ScanWord]]:
    return [line(BODY, 100, y + i * 45, block=block, line=i) for i in range(n)]


def test_the_largest_block_at_the_top_is_the_title() -> None:
    for y, kind in ((300, "title"), (0.7 * PAGE_H, "heading")):
        title = line("Grote titel hier", 100, y, block=0, line=0, h=60, cw=30)
        layout = layout_page(page(title, *body_page(y + 150, block=1)))
        first = layout.paras[0]
        assert first.lines[0].text == "Grote titel hier"
        assert first.kind == kind, y


def test_a_short_line_before_a_paragraph_is_a_heading() -> None:
    for text, kind in (("Eerste meditatie", "heading"), ("Eerste meditatie.", "para")):
        layout = layout_page(
            page(
                *body_page(500, block=0, n=3),
                line(text, 100, 700, block=1, line=0),
                line("Het woord woord woord woord", 100, 745, block=1, line=1),
                line(BODY, 100, 790, block=1, line=2),
                line(BODY, 100, 835, block=1, line=3),
            )
        )
        found = [p for p in layout.paras if p.lines[0].text == text]
        assert len(found) == 1
        assert found[0].kind == kind, text


def test_numbered_lines_are_list_items() -> None:
    numbered = [
        line(f"{k} woord woord woord woord", 100, 500 + k * 45, block=0, line=k) for k in (1, 2, 3)
    ]
    chain = sorted(lines_of(page(*numbered)), key=lambda ln: ln.y0)
    paras = split_paragraphs(chain, 15.0)
    assert [p.kind for p in paras] == ["list", "list", "list"]
    plain = [
        line("U woord woord woord woord", 100, 500 + k * 45, block=0, line=k) for k in (1, 2, 3)
    ]
    chain = sorted(lines_of(page(*plain)), key=lambda ln: ln.y0)
    assert [p.kind for p in split_paragraphs(chain, 15.0)] == ["para"]


def test_short_lines_at_body_size_are_list_items() -> None:
    names = ("Jan", "Piet de Vries", "Klaas", "Marie Jansen")
    lines = [line(t, 100, 500 + i * 45, block=0, line=i) for i, t in enumerate(names)]
    chain = sorted(lines_of(page(*lines)), key=lambda ln: ln.y0)
    paras = split_paragraphs(chain, 15.0)
    assert [(p.lines[0].text, p.kind) for p in paras] == [(t, "list") for t in names]


def test_furniture_is_not_in_the_paragraphs() -> None:
    head = line("Filosofie Magazine 2", 100, 60, block=0, line=0)
    layout = layout_page(page(head, *body_page(150, block=1, n=8)))
    assert layout.paras
    assert all(w.text != "Filosofie" for p in layout.paras for ln in p.lines for w in ln.words)


def test_boxes_with_no_width_or_height_do_not_break_the_paragraphs() -> None:
    for w, h in ((0.0, 30 / PAGE_H), (15 / PAGE_W, 0.0), (0.0, 0.0)):
        flat = ScanWord(text="x", conf=0.9, x=100 / PAGE_W, y=545 / PAGE_H, w=w, h=h, block=0,
                        line=1)  # fmt: skip
        chain = lines_of(page(line("Het huis is groot.", 100, 500, block=0, line=0), [flat]))
        paras = split_paragraphs(sorted(chain, key=lambda ln: ln.y0), 15)
        assert sorted(w.text for p in paras for ln in p.lines for w in ln.words) == [
            "Het", "groot.", "huis", "is", "x"
        ]  # fmt: skip


def test_a_word_with_a_zero_height_box_does_not_break_the_reading_order() -> None:
    # A degenerate box from the engine: the line above has no height.
    p = page(
        line("woord woord", 100, 500, block=0, line=0, h=0),
        line("woord woord", 100, 545, block=0, line=1),
    )
    chains = ordered(p)
    assert sum(len(c) for c in chains) == 2


# Kinds from the layout detector's regions


def test_a_line_in_a_paragraph_title_region_is_a_heading() -> None:
    # a line at body size right on top of its paragraph: the rules read it as the paragraph's
    # first line; in a paragraph_title region it is a heading, in a doc_title region the title
    lines = [line("Het eerste deel", 100, 500, block=0, line=0, region=0)]
    lines += [line(BODY, 100, 545 + i * 45, block=0, line=1 + i, region=1) for i in range(4)]
    plain = layout_page(page(*lines))
    assert [(p.kind, len(p.lines)) for p in plain.paras] == [("para", 5)]
    for label, kind in (("paragraph_title", "heading"), ("doc_title", "title")):
        regions = [region(label, 90, 490, 400, 540), region("text", 90, 540, 600, 760)]
        layout = layout_page(page(*lines, regions=regions))
        assert [(p.kind, p.lines[0].text, len(p.lines)) for p in layout.paras] == [
            (kind, "Het eerste deel", 1),
            ("para", BODY, 4),
        ], label


def test_lines_in_page_edge_regions_are_furniture_with_their_label() -> None:
    # mid-page lines the rules keep; the detector's page-edge classes leave them out
    labels = ("header", "footer", "number", "header_image", "footer_image")
    lines = [line(BODY, 100, 500 + i * 45, block=0, line=i) for i in range(6)]
    regions = []
    for i, label in enumerate(labels):
        y = 1000 + 200 * i
        lines.append(line(f"Rand {label}", 100, y, block=1 + i, line=0, region=i))
        regions.append(region(label, 90, y - 10, 600, y + 40))
    layout = layout_page(page(*lines, regions=regions))
    marks = {ln.text: ln.furniture for ch in layout.chains for ln in ch}
    assert {label: marks[f"Rand {label}"] for label in labels} == {
        "header": "header",
        "footer": "footer",
        "number": "number",
        "header_image": "header",
        "footer_image": "footer",
    }
    assert all(not ln.text.startswith("Rand") for p in layout.paras for ln in p.lines)


def test_captions_footnotes_and_side_text_are_kept_and_marked() -> None:
    labels = (("figure_title", "caption"), ("vision_footnote", "footnote"), ("aside_text", "aside"))
    lines = [line(BODY, 100, 500 + i * 45, block=0, line=i) for i in range(6)]
    regions = []
    for i, (label, _) in enumerate(labels):
        y = 1000 + 300 * i
        lines.append(line(f"Bij {label} hoort deze zin", 100, y, block=1 + i, line=0, region=i))
        regions.append(region(label, 90, y - 10, 900, y + 40))
    layout = layout_page(page(*lines, regions=regions))
    got = {p.lines[0].text: (p.kind, p.mark) for p in layout.paras}
    assert got[BODY] == ("para", None)
    for label, mark in labels:
        assert got[f"Bij {label} hoort deze zin"] == ("para", mark)


def test_without_regions_the_rules_decide_as_before() -> None:
    title = line("Grote titel hier", 100, 300, block=0, line=0, h=60, cw=30)
    head = line("Filosofie Magazine 2", 100, 60, block=1, line=0)
    number = line("12", 300, 2700, block=2, line=0)
    body = [line(BODY, 100, 450 + i * 45, block=3, line=i) for i in range(6)]

    def shape(p: ScanPage) -> tuple[list[tuple[str, str | None, list[str]]], list[str]]:
        lay = layout_page(p)
        paras = [(q.kind, q.mark, [ln.text for ln in q.lines]) for q in lay.paras]
        return paras, [ln.furniture for ch in lay.chains for ln in ch]

    rules = shape(page(title, head, number, *body))
    assert rules[0][0][:2] == ("title", None)
    assert sorted(f for f in rules[1] if f) == ["head", "head"]
    # regions elsewhere on the page leave the lines outside every region to the rules
    other = [region("paragraph_title", 1500, 1500, 1900, 1550), region("header", 0, 0, 50, 50)]
    assert shape(page(title, head, number, *body, regions=other)) == rules


def _rule_kinds() -> set[str]:
    """Every furniture kind :func:`mark_furniture` sets, read from its source."""
    tree = ast.parse(inspect.getsource(mark_furniture).lstrip())
    kinds = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant):
            target = node.targets[0]
            name = target.attr if isinstance(target, ast.Attribute) else getattr(target, "id", "")
            if name in ("furniture", "kind") and node.value.value:
                kinds.add(node.value.value)
    return kinds


def test_every_left_out_reason_is_listed() -> None:
    kinds = _rule_kinds()
    assert {"head", "sideways", "address", "code", "label", "logo", "noise"} <= kinds
    reasons = kinds | {layout_page_reason(label) for label in layout_detect.DROP}
    assert reasons == set(REASONS)


def layout_page_reason(label: str) -> str:
    """The furniture a line in a ``label`` region gets."""
    lines = [line(BODY, 100, 500 + i * 45, block=0, line=i) for i in range(6)]
    lines.append(line("Rand van de pagina", 100, 1200, block=1, line=0, region=0))
    layout = layout_page(page(*lines, regions=[region(label, 90, 1190, 700, 1240)]))
    return next(ln.furniture for ch in layout.chains for ln in ch if ln.text.startswith("Rand"))


def test_a_rules_heading_inside_a_text_region_is_a_paragraph() -> None:
    title = line("Grote titel hier", 100, 300, block=0, line=0, h=60, cw=30)
    body = body_page(450, block=1)
    assert layout_page(page(title, *body)).paras[0].kind == "title"
    for label in ("text", "figure_title"):
        in_text = [w.model_copy(update={"region": 0}) for w in title]
        regions = [region(label, 90, 290, 700, 370)]
        first = layout_page(page(in_text, *body, regions=regions)).paras[0]
        assert (first.lines[0].text, first.kind) == ("Grote titel hier", "para"), label


def test_a_line_split_evenly_between_a_region_and_none_keeps_the_rules() -> None:
    """A tie is no majority: the line is in no region, whichever word comes first."""
    for first, second in ((0, None), (None, 0)):
        words = [
            LWord("Kopje", 1.0, 0, 0, 50, 10, 0, 0, region=first),
            LWord("tekst", 1.0, 60, 0, 110, 10, 0, 0, region=second),
        ]
        assert Line(words).region is None
