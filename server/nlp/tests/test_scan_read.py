"""Reading a scanned page: the engine's letters, in ML Kit's blocks (``scan_read``).

CI has no models: the engine's lines are crafted (``scan_read._engine_lines`` patched).
"""

from __future__ import annotations

import pytest
from PIL import Image
from scan_helpers import PAGE_H, PAGE_W, line, page

from vuurtoren_nlp import rapid, scan_read
from vuurtoren_nlp.models import ScanWord
from vuurtoren_nlp.scan_read import place_words


def eline(text: str, x: float, y: float, *, h: float = 30, cw: float = 15) -> rapid.Line:
    """One line as the engine reads it, in photo pixels (the photo is PAGE_W x PAGE_H)."""
    words = []
    for word in text.split():
        w = cw * len(word)
        words.append(rapid.Word(word, 0.95, x, y, x + w, y + h))
        x += w + cw
    return rapid.Line(words)


def engine(monkeypatch: pytest.MonkeyPatch, *lines: rapid.Line) -> None:
    monkeypatch.setattr(scan_read, "_engine_lines", lambda img: list(lines))


def read(monkeypatch: pytest.MonkeyPatch, hint, *lines: rapid.Line) -> list[ScanWord]:
    engine(monkeypatch, *lines)
    return scan_read.RapidReader().read_page(Image.new("RGB", (PAGE_W, PAGE_H), "white"), hint)


def two_columns():
    """Block 0 left (x 100), block 1 right (x 1100), two lines each."""
    return page(
        line("aaa bbb ccc", 100, 100, block=0, line=0),
        line("ddd eee fff", 100, 140, block=0, line=1),
        line("ggg hhh iii", 1100, 100, block=1, line=2),
        line("jjj kkk lll", 1100, 140, block=1, line=3),
    )


def test_words_take_the_mlkit_block_they_sit_in(monkeypatch: pytest.MonkeyPatch) -> None:
    # the engine reads across the gutter: one line holds words of both columns
    across = eline("aaa bbb ccc", 100, 100)
    across.words += eline("ggg hhh iii", 1100, 100).words
    across = rapid.Line(across.words)
    out = read(monkeypatch, two_columns(), across)
    blocks = {w.text: w.block for w in out}
    assert blocks == {"aaa": 0, "bbb": 0, "ccc": 0, "ggg": 1, "hhh": 1, "iii": 1}
    # split into two lines at the gutter
    assert len({w.line for w in out if w.block == 0}) == 1
    assert {w.line for w in out if w.block == 0}.isdisjoint({w.line for w in out if w.block == 1})


def test_the_letters_come_from_the_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    hint = page(line("hj", 100, 100, block=0, line=0))
    out = read(monkeypatch, hint, eline("hij", 100, 100))
    assert [w.text for w in out] == ["hij"]
    assert out[0].block == 0


def test_engine_lines_are_never_mixed(monkeypatch: pytest.MonkeyPatch) -> None:
    # ML Kit's line is tall (a curved page): its box covers two printed lines
    hint = page(line("een twee", 100, 100, block=0, line=0, h=80))
    out = read(monkeypatch, hint, eline("een twee", 100, 100), eline("drie vier", 100, 145))
    lines = {w.text: w.line for w in out}
    assert lines["een"] == lines["twee"] != lines["drie"] == lines["vier"]
    assert {w.block for w in out} == {0}


def test_a_line_mlkit_missed_inside_a_column_joins_that_column(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hint = page(
        line("aaa bbb ccc", 100, 100, block=0, line=0),
        line("ddd eee fff", 100, 200, block=0, line=1),
    )
    out = read(monkeypatch, hint, eline("mmm nnn", 100, 150))
    assert {w.block for w in out} == {0}
    assert out[0].line > 1


def test_a_word_mlkit_did_not_see_keeps_its_own_line(monkeypatch: pytest.MonkeyPatch) -> None:
    out = read(monkeypatch, two_columns(), eline("los woord", 100, 2000))
    assert {w.block for w in out} == {2}
    assert len({w.line for w in out}) == 1
    assert out[0].line > 3


def test_a_hint_line_the_engine_did_not_read_is_dropped(monkeypatch: pytest.MonkeyPatch) -> None:
    out = read(monkeypatch, two_columns(), eline("aaa bbb ccc", 100, 100))
    assert [w.text for w in out] == ["aaa", "bbb", "ccc"]


def test_without_a_hint_the_engine_layout_is_used(monkeypatch: pytest.MonkeyPatch) -> None:
    lines = (eline("een twee", 100, 100), eline("drie", 100, 140))
    for hint in (None, page()):
        out = read(monkeypatch, hint, *lines)
        assert [(w.text, w.block, w.line) for w in out] == [
            ("een", 0, 0),
            ("twee", 0, 0),
            ("drie", 1, 1),
        ]


def test_the_photo_is_not_straightened(monkeypatch: pytest.MonkeyPatch) -> None:
    from vuurtoren_nlp import straighten

    def boom(*a: object, **k: object) -> None:
        raise AssertionError("straightened")

    monkeypatch.setattr(straighten, "straighten_page", boom)
    assert read(monkeypatch, None, eline("een", 100, 100))


def test_boxes_are_fractions_of_the_photo(monkeypatch: pytest.MonkeyPatch) -> None:
    engine(monkeypatch, rapid.Line([rapid.Word("woord", 0.8, 100, 400, 300, 440)]))
    out = scan_read.RapidReader().read_page(Image.new("RGB", (1000, 2000)), None)
    assert (out[0].x, out[0].y, out[0].w, out[0].h) == pytest.approx((0.1, 0.2, 0.2, 0.02))
    assert out[0].conf == pytest.approx(0.8)


def test_boxes_past_the_edge_are_clipped(monkeypatch: pytest.MonkeyPatch) -> None:
    engine(monkeypatch, rapid.Line([rapid.Word("rand", 1.2, -5, 10, 1010, 50)]))
    w = scan_read.RapidReader().read_page(Image.new("RGB", (1000, 2000)), None)[0]
    assert (w.x, w.w, w.conf) == (0.0, 1.0, 1.0)


def test_long_text_is_cut_to_100(monkeypatch: pytest.MonkeyPatch) -> None:
    engine(monkeypatch, rapid.Line([rapid.Word("x" * 150, 0.9, 10, 10, 900, 40)]))
    w = scan_read.RapidReader().read_page(Image.new("RGB", (1000, 2000)), None)[0]
    assert w.text == "x" * 100


def test_the_reader_needs_the_models(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    monkeypatch.setenv("VUURTOREN_SCAN_MODELS", str(tmp_path))
    assert not scan_read.RapidReader().available()


def test_place_words_is_order_stable() -> None:
    hint = two_columns()
    words = [
        ScanWord(text="b", x=0.6, y=0.04, w=0.02, h=0.01, block=0, line=0),
        ScanWord(text="a", x=0.05, y=0.04, w=0.02, h=0.01, block=0, line=0),
    ]
    out = place_words(words, hint)
    assert [w.text for w in out] == ["a", "b"]


def test_pages_share_one_engine_one_page_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    import threading
    import time

    built: list[int] = []
    running, most = 0, 0
    guard = threading.Lock()

    def fake_engine(arr: object) -> object:
        nonlocal running, most
        with guard:
            running += 1
            most = max(most, running)
        time.sleep(0.02)
        with guard:
            running -= 1
        return None

    def build(n_threads: int) -> object:
        built.append(n_threads)
        return fake_engine

    monkeypatch.setattr(scan_read, "_build_engine", build)
    monkeypatch.setattr(scan_read, "_shared", None)
    monkeypatch.setattr(rapid, "lines_of", lambda result, lang: [])
    monkeypatch.delenv("VUURTOREN_OCR_THREADS", raising=False)
    monkeypatch.setattr("os.cpu_count", lambda: 64)
    img = Image.new("RGB", (40, 40), "white")
    workers = [threading.Thread(target=scan_read._engine_lines, args=(img,)) for _ in range(6)]
    for t in workers:
        t.start()
    for t in workers:
        t.join()
    assert len(built) == 1
    assert most == 1
    assert built[0] == scan_read.MAX_THREADS


def test_a_word_is_compared_only_with_hint_words_near_it(monkeypatch: pytest.MonkeyPatch) -> None:
    rows, cols = 60, 12
    grid = [
        ScanWord(
            text="w",
            conf=0.9,
            x=c / cols,
            y=r / rows,
            w=0.6 / cols,
            h=0.6 / rows,
            block=c // 6,
            line=r,
        )
        for r in range(rows)
        for c in range(cols)
    ]
    hint = page()
    hint = hint.model_copy(update={"words": grid})
    calls = 0
    overlap = scan_read._overlap

    def counted(a: ScanWord, b: object) -> float:
        nonlocal calls
        calls += 1
        return overlap(a, b)  # type: ignore[arg-type]

    monkeypatch.setattr(scan_read, "_overlap", counted)
    out = place_words(grid, hint)
    assert [w.block for w in out] == sorted(w.block for w in grid)
    assert calls < 20 * len(grid)
