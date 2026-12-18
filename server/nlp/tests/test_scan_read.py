"""Reading a scanned page: the engine's letters, in ML Kit's blocks (``scan_read``).

CI has no models: the engine's lines are crafted (``scan_read._engine_lines`` patched).
"""

from __future__ import annotations

import pytest
from PIL import Image
from scan_helpers import PAGE_H, PAGE_W, line, page

from vuurtoren_nlp import layout_detect, rapid, scan_models, scan_read
from vuurtoren_nlp.layout_detect import Region
from vuurtoren_nlp.models import ScanPage, ScanWord
from vuurtoren_nlp.scan_read import place_in_regions, place_words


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


def read(monkeypatch: pytest.MonkeyPatch, hint, *lines: rapid.Line, regions=()) -> list[ScanWord]:
    engine(monkeypatch, *lines)
    img = Image.new("RGB", (PAGE_W, PAGE_H), "white")
    return scan_read.RapidReader().read_page(img, hint, regions)


def region(x0: float, y0: float, x1: float, y1: float, label: str = "text") -> Region:
    """A detector region from page pixels (the page is PAGE_W x PAGE_H)."""
    return Region(label, 0.9, x0 / PAGE_W, y0 / PAGE_H, x1 / PAGE_W, y1 / PAGE_H)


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


def test_words_take_the_region_that_holds_them(monkeypatch: pytest.MonkeyPatch) -> None:
    regions = [region(0, 0, 1000, 300), region(1000, 0, 2000, 300), region(0, 1400, 2000, 1680)]
    out = read(
        monkeypatch,
        None,
        eline("aaa bbb", 100, 100),
        eline("ccc", 1100, 100),
        # 15 of its 60 pixels in region 0, 45 in region 1
        rapid.Line([rapid.Word("eeee", 0.9, 985, 200, 1045, 230)]),
        # 5 of its 30 pixels high in region 2: under MATCH
        eline("rand", 100, 1675),
        eline("ddd", 100, 2000),
        regions=regions,
    )
    assert {w.text: w.region for w in out} == {
        "aaa": 0,
        "bbb": 0,
        "ccc": 1,
        "eeee": 1,
        "rand": None,
        "ddd": None,
    }


def test_without_a_hint_regions_are_the_blocks(monkeypatch: pytest.MonkeyPatch) -> None:
    # the detector reads the right column first: blocks follow its order, not the place
    regions = [region(1000, 0, 2000, 300), region(0, 0, 1000, 300)]
    out = read(
        monkeypatch,
        None,
        eline("aaa bbb", 100, 100),
        eline("ggg hhh", 1100, 100),
        eline("ccc", 100, 150),
        eline("los", 100, 2000),
        regions=regions,
    )
    blocks = {w.text: w.block for w in out}
    assert {k: blocks[k] for k in ("aaa", "bbb", "ccc", "ggg", "hhh")} == {
        "aaa": 1,
        "bbb": 1,
        "ccc": 1,
        "ggg": 0,
        "hhh": 0,
    }
    assert blocks["los"] >= len(regions)
    assert [w.text for w in out] == ["ggg", "hhh", "aaa", "bbb", "ccc", "los"]
    lines = {w.text: w.line for w in out}
    assert lines["aaa"] == lines["bbb"] != lines["ccc"]


def test_with_a_hint_blocks_stay_mlkit(monkeypatch: pytest.MonkeyPatch) -> None:
    across = eline("aaa bbb ccc", 100, 100)
    across = rapid.Line(across.words + eline("ggg hhh iii", 1100, 100).words)
    regions = [region(0, 0, 2000, 300)]
    out = read(monkeypatch, two_columns(), across, regions=regions)
    assert out == [
        w.model_copy(update={"region": 0}) for w in read(monkeypatch, two_columns(), across)
    ]
    assert {w.text: w.block for w in out} == {
        "aaa": 0,
        "bbb": 0,
        "ccc": 0,
        "ggg": 1,
        "hhh": 1,
        "iii": 1,
    }


def test_no_regions_change_nothing() -> None:
    words = [
        ScanWord(text="b", x=0.6, y=0.04, w=0.02, h=0.01, block=1, line=1),
        ScanWord(text="a", x=0.05, y=0.04, w=0.02, h=0.01, block=0, line=0),
    ]
    for hint in (None, page(), two_columns()):
        assert place_in_regions(words, [], hint) == place_words(words, hint)


def photo() -> Image.Image:
    return Image.new("RGB", (PAGE_W, PAGE_H), "white")


@pytest.fixture
def detector_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(layout_detect, "available", lambda: True)


@pytest.mark.usefixtures("detector_on")
def test_a_photo_reads_with_its_regions(monkeypatch: pytest.MonkeyPatch) -> None:
    engine(monkeypatch, eline("aaa bbb", 100, 100), eline("ccc", 100, 2000))
    monkeypatch.setattr(layout_detect, "detect", lambda img: [region(0, 0, 1000, 300, "doc_title")])
    out = scan_read.read_photo(photo(), 3, None)
    assert (out.n, out.width, out.height) == (3, PAGE_W, PAGE_H)
    assert out.engine == scan_read.reader().name
    assert out.layout == layout_detect.NAME
    assert [r.model_dump() for r in out.regions] == [
        {
            "label": "doc_title",
            "score": 0.9,
            "x": 0.0,
            "y": 0.0,
            "w": 0.5,
            "h": pytest.approx(300 / PAGE_H),
        }
    ]
    assert {w.text: w.region for w in out.words} == {"aaa": 0, "bbb": 0, "ccc": None}


@pytest.mark.usefixtures("detector_on")
def test_the_detector_runs_outside_the_engine_lock(monkeypatch: pytest.MonkeyPatch) -> None:
    """``detect`` and the engine each take ``_run_lock`` (not re-entrant): never one inside the
    other, or the page waits for ever."""

    def free() -> None:
        assert scan_read._run_lock.acquire(timeout=1), "the engine lock is already held"
        scan_read._run_lock.release()

    def detect(img: Image.Image) -> list[Region]:
        free()
        return [region(0, 0, 1000, 300)]

    def lines(img: Image.Image) -> list[rapid.Line]:
        free()
        return [eline("aaa", 100, 100)]

    monkeypatch.setattr(layout_detect, "detect", detect)
    monkeypatch.setattr(scan_read, "_engine_lines", lines)
    assert scan_read.read_photo(photo(), 1, None).regions


def failing(img: Image.Image) -> list[Region]:
    raise ValueError("geheim")


@pytest.mark.parametrize("how", ["raises", "switched off", "failed to build", "not fetched"])
def test_a_detector_failure_keeps_todays_page(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, how: str
) -> None:
    engine(monkeypatch, eline("geheim woord", 100, 100), eline("ccc", 100, 2000))
    hint = two_columns()
    today = ScanPage(
        n=1,
        width=hint.width,
        height=hint.height,
        words=scan_read.RapidReader().read_page(photo(), hint),
        engine=scan_read.RapidReader.name,
    )
    monkeypatch.setattr(layout_detect, "_runtime_installed", lambda: True)
    monkeypatch.setattr(layout_detect, "_build_error", None)
    monkeypatch.setattr(scan_models, "layout_present", lambda: True)
    monkeypatch.delenv("VUURTOREN_LAYOUT", raising=False)
    monkeypatch.setattr(layout_detect, "detect", lambda img: [region(0, 0, 2000, 2800)])
    if how == "raises":
        monkeypatch.setattr(layout_detect, "detect", failing)
    elif how == "switched off":
        monkeypatch.setenv("VUURTOREN_LAYOUT", "rules")
    elif how == "failed to build":
        monkeypatch.setattr(layout_detect, "_build_error", "broken file")
    else:
        monkeypatch.setattr(scan_models, "layout_present", lambda: False)
    with caplog.at_level("DEBUG"):
        out = scan_read.read_photo(photo(), 1, hint)
    assert out == today
    assert (out.regions, out.layout) == ([], None)
    assert "geheim" not in caplog.text


def test_without_a_hint_a_line_is_cut_where_its_region_changes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # the engine reads across the gutter; "zz" sits in the gutter, in no region, and takes the
    # region of the word before it (a tie goes left, as in place_words)
    across = rapid.Line(
        eline("aaa bbb", 100, 100).words
        + [rapid.Word("zz", 0.9, 1010, 100, 1040, 130)]
        + eline("ggg hhh", 1100, 100).words
    )
    regions = [region(0, 0, 1000, 300), region(1050, 0, 2000, 300)]
    out = read(monkeypatch, None, across, regions=regions)
    assert {w.text: (w.block, w.region) for w in out} == {
        "aaa": (0, 0),
        "bbb": (0, 0),
        "zz": (0, None),
        "ggg": (1, 1),
        "hhh": (1, 1),
    }
    lines = {w.text: w.line for w in out}
    assert lines["aaa"] == lines["bbb"] == lines["zz"] != lines["ggg"] == lines["hhh"]
