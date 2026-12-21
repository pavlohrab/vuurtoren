"""Context translation for the mt-eval settings: the cut-back of a context translation into
sentences, and the fall-back to the sentence alone when it cannot be cut (Review Focus 5)."""

from __future__ import annotations

import dataclasses
import json
import sys
from pathlib import Path

import pytest

from vuurtoren_nlp import translate as mt
from vuurtoren_nlp.align import AttentionResult

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.context import cut_back, translate_paragraph, translate_prev  # noqa: E402
from mt_eval.run import run_setting, write_run  # noqa: E402
from mt_eval.settings import SETTINGS  # noqa: E402
from mt_eval.testset import Item, bucket_of  # noqa: E402

OPTS = mt.DEFAULT_DECODE


def _rows(
    looks: list[int], n_src: int, bounds: list[int], strength: float = 0.9
) -> list[list[float]]:
    """One attention row per target piece: ``strength`` spread over the source sentence it
    looks at, the rest spread over the other sources."""
    rows = []
    for k in looks:
        a, b = bounds[k], bounds[k + 1]
        own, other = b - a, n_src - (b - a)
        rows.append(
            [strength / own if a <= s < b else (1 - strength) / other for s in range(n_src)]
        )
    return rows


SRC = ["▁Ik", "▁bel", ".", "▁Hij", "▁komt", "."]
TGT = ["▁I", "▁call", ".", "▁He", "▁comes", "."]


def test_two_sentences_cut_at_the_period() -> None:
    bounds = [0, 3, 6]
    res = AttentionResult("I call. He comes.", SRC, TGT, _rows([0, 0, 0, 1, 1, 1], 6, bounds))
    assert cut_back(res, bounds) == ["I call.", "He comes."]


def test_the_cut_follows_the_attention_not_the_first_period() -> None:
    src = ["▁A", ".", "▁B", ".", "▁C", "."]
    tgt = ["▁X", ".", "▁Y", ".", "▁Z", "."]
    bounds = [0, 4, 6]
    res = AttentionResult("X. Y. Z.", src, tgt, _rows([0, 0, 0, 0, 1, 1], 6, bounds))
    assert cut_back(res, bounds) == ["X. Y.", "Z."]


def test_merged_sentence_fails() -> None:
    bounds = [0, 3, 6]
    tgt = ["▁I", "▁call", "▁and", "▁he", "▁comes", "."]
    res = AttentionResult("I call and he comes.", SRC, tgt, _rows([0, 0, 0, 1, 1, 1], 6, bounds))
    assert cut_back(res, bounds) is None


def test_low_mass_fails() -> None:
    bounds = [0, 3, 6]
    even = [[1 / 6] * 6 for _ in TGT]
    assert cut_back(AttentionResult("I call. He comes.", SRC, TGT, even), bounds) is None


def test_a_dropped_sentence_fails() -> None:
    bounds = [0, 3, 6]
    tgt = ["▁I", "▁call", "."]
    res = AttentionResult("I call.", SRC, tgt, _rows([0, 0, 0], 6, bounds))
    assert cut_back(res, bounds) is None


def test_the_end_of_sentence_column_counts_against_the_mass() -> None:
    bounds = [0, 3, 6]
    # Each row gives 0.5 to its own sentence and 0.5 to the </s> column (index 6).
    rows = [
        [0.5 / 3 if bounds[k] <= s < bounds[k + 1] else 0.0 for s in range(6)] + [0.5]
        for k in (0, 0, 0, 1, 1, 1)
    ]
    assert cut_back(AttentionResult("I call. He comes.", SRC, TGT, rows), bounds) is None


class FakeEngine:
    """``translate`` upper-cases each text; ``encode`` splits on spaces; ``translate_pieces``
    answers with ``context`` and records the pieces it was given."""

    def __init__(self, context: AttentionResult | None = None) -> None:
        self.context = context
        self.alone: list[list[str]] = []
        self.pieces: list[list[list[str]]] = []

    def translate(self, texts: list[str], options: object = OPTS) -> list[str]:
        self.alone.append(texts)
        return [t.upper() for t in texts]

    def encode(self, text: str) -> list[str]:
        return text.split()

    def translate_pieces(
        self, pieces: list[list[str]], options: object = OPTS
    ) -> list[AttentionResult]:
        self.pieces.append(pieces)
        assert self.context is not None
        return [self.context for _ in pieces]


def test_prev_falls_back_to_alone() -> None:
    merged = AttentionResult(
        "I call and he comes.",
        SRC,
        ["▁I", "▁call", "▁and", "▁he", "▁comes", "."],
        _rows([0, 0, 0, 1, 1, 1], 6, [0, 3, 6]),
    )
    engine = FakeEngine(merged)
    assert translate_prev(engine, "Ik bel .", "Hij komt .", OPTS) == ("HIJ KOMT .", False)
    assert engine.pieces == [[["Ik", "bel", ".", "Hij", "komt", "."]]]
    assert engine.alone == [["Hij komt ."]]


def test_prev_takes_its_own_segment() -> None:
    res = AttentionResult("I call. He comes.", SRC, TGT, _rows([0, 0, 0, 1, 1, 1], 6, [0, 3, 6]))
    engine = FakeEngine(res)
    assert translate_prev(engine, "Ik bel .", "Hij komt .", OPTS) == ("He comes.", True)
    assert engine.alone == []


def test_first_sentence_has_no_context() -> None:
    engine = FakeEngine()
    assert translate_prev(engine, None, "Ik bel.", OPTS) == ("IK BEL.", False)
    assert engine.alone == [["Ik bel."]]
    assert engine.pieces == []


def test_paragraph_cut_gives_each_sentence_its_own_english() -> None:
    src = ["▁A", ".", "▁B", ".", "▁C", "."]
    tgt = ["▁X", ".", "▁Y", ".", "▁Z", "."]
    bounds = [0, 2, 4, 6]
    engine = FakeEngine(AttentionResult("X. Y. Z.", src, tgt, _rows([0, 0, 1, 1, 2, 2], 6, bounds)))
    assert translate_paragraph(engine, ["A .", "B .", "C ."], OPTS) == (
        ["X.", "Y.", "Z."],
        [True, True, True],
    )
    assert engine.pieces == [[["A", ".", "B", ".", "C", "."]]]


def test_paragraph_that_cannot_be_cut_is_translated_sentence_by_sentence() -> None:
    src = ["▁A", ".", "▁B", ".", "▁C", "."]
    tgt = ["▁X", "▁and", "▁Y", ".", "▁Z", "."]
    bounds = [0, 2, 4, 6]
    engine = FakeEngine(
        AttentionResult("X and Y. Z.", src, tgt, _rows([0, 0, 1, 1, 2, 2], 6, bounds))
    )
    assert translate_paragraph(engine, ["A .", "B .", "C ."], OPTS) == (
        ["A .", "B .", "C ."],
        [False, False, False],
    )
    assert engine.alone == [["A .", "B .", "C ."]]


def test_context_settings_are_registered() -> None:
    assert SETTINGS["ctx-prev"].context == "prev"
    assert SETTINGS["ctx-para"].context == "para"
    assert SETTINGS["ctx-prev"].decode == SETTINGS["ctx-para"].decode == mt.DEFAULT_DECODE


def _item(id: str, nl: str, doc: str | None, idx: int | None) -> Item:
    return Item(
        id=id,
        nl=nl,
        source="story" if doc else "tatoeba",
        level=None,
        words=len(nl.split()),
        bucket=bucket_of(len(nl.split())),
        split="build",
        doc=doc,
        para=0 if doc else None,
        idx=idx,
        ref_en=None,
        ref_kind="none",
        licence="CC BY 2.0 FR",
    )


class SplitEngine:
    """Translates by upper-casing. A context source of ``n`` sentences comes back as their
    upper-cased words with attention that looks at the right sentence, so it can always be cut."""

    def __init__(self) -> None:
        self.alone: list[list[str]] = []
        self.pieces: list[list[list[str]]] = []

    def translate(self, texts: list[str], options: object = OPTS) -> list[str]:
        self.alone.append(texts)
        return [t.upper() for t in texts]

    def encode(self, text: str) -> list[str]:
        return ["▁" + w for w in text.split()]

    def translate_pieces(
        self, pieces: list[list[str]], options: object = OPTS
    ) -> list[AttentionResult]:
        self.pieces.append(pieces)
        out = []
        for src in pieces:
            tgt = [p.upper() for p in src]
            bounds = [0] + [i + 1 for i, p in enumerate(src) if p.endswith(".")]
            looks = [
                next(k for k in range(len(bounds) - 1) if t < bounds[k + 1])
                for t in range(len(tgt))
            ]
            out.append(AttentionResult("", src, tgt, _rows(looks, len(src), bounds, 1.0)))
        return out


DOC = ["Ik bel op.", "Hij komt morgen.", "Wij eten samen."]
PARAS = {("story:x", 0): DOC}


def test_ctx_prev_run_fills_cut_ok() -> None:
    items = [_item(f"story:x:{k}", s, "story:x", k) for k, s in enumerate(DOC)]
    items.append(_item("tatoeba:1", "Goedemorgen.", None, None))
    rows = run_setting(SplitEngine(), items, PARAS, SETTINGS["ctx-prev"])
    assert [r["en"] for r in rows] == [
        "IK BEL OP.",
        "HIJ KOMT MORGEN.",
        "WIJ ETEN SAMEN.",
        "GOEDEMORGEN.",
    ]
    assert [r["cut_ok"] for r in rows] == [None, True, True, None]


def test_ctx_para_run_takes_each_items_own_sentence() -> None:
    items = [_item(f"story:x:{k}", s, "story:x", k) for k, s in enumerate(DOC)]
    engine = SplitEngine()
    rows = run_setting(engine, items[1:], PARAS, SETTINGS["ctx-para"])
    assert [r["en"] for r in rows] == ["HIJ KOMT MORGEN.", "WIJ ETEN SAMEN."]
    assert [r["cut_ok"] for r in rows] == [True, True]
    assert len(engine.pieces) == 1 and len(engine.pieces[0]) == 1
    assert engine.alone == []


@pytest.mark.parametrize("setting", ["ctx-prev", "ctx-para"])
def test_a_context_run_refuses_an_item_that_is_not_its_paragraphs_sentence(setting: str) -> None:
    item = _item("story:x:1", "Iets anders.", "story:x", 1)
    with pytest.raises(ValueError, match="story:x:1"):
        run_setting(SplitEngine(), [item], PARAS, SETTINGS[setting])


needs_mt = pytest.mark.skipif(
    not all((mt.model_dir() / f).is_file() for f in mt.MODEL_FILES), reason="MT model not installed"
)


@needs_mt
def test_real_model_context_is_cut_or_falls_back_to_alone() -> None:
    engine = mt.MtEngine(mt.model_dir())
    prev, sentence = "Mijn zus woont in Utrecht.", "Zij heeft twee katten en een hond."
    alone = engine.translate([sentence])[0]
    en, ok = translate_prev(engine, prev, sentence, OPTS)
    assert en.strip()
    assert ok or en == alone
    english, oks = translate_paragraph(engine, [prev, sentence], OPTS)
    assert all(e.strip() for e in english)
    assert all(oks) or english == engine.translate([prev, sentence])


@needs_mt
def test_real_model_segments_join_back_to_the_translation() -> None:
    engine = mt.MtEngine(mt.model_dir())
    a, b = "Mijn zus woont in Utrecht.", "Zij heeft twee katten en een hond."
    pa, pb = engine.encode(a), engine.encode(b)
    res = engine.translate_pieces([pa + pb])[0]
    cut = cut_back(res, [0, len(pa), len(pa) + len(pb)], min_mass=0.0)
    assert cut is not None
    assert " ".join(cut) == res.translation


@pytest.mark.parametrize("end", ['."', "?)", "!’"])
def test_a_sentence_mark_before_closing_quotes_or_brackets_is_a_cut_point(end: str) -> None:
    bounds = [0, 3, 6]
    tgt = ["▁I", "▁call", end, "▁He", "▁comes", "."]
    res = AttentionResult("", SRC, tgt, _rows([0, 0, 0, 1, 1, 1], 6, bounds))
    assert cut_back(res, bounds) == [f"I call{end}", "He comes."]


def test_a_closing_quote_without_a_sentence_mark_is_no_cut_point() -> None:
    bounds = [0, 3, 6]
    tgt = ["▁I", "▁call", '"', "▁He", "▁comes", "."]
    res = AttentionResult("", SRC, tgt, _rows([0, 0, 0, 1, 1, 1], 6, bounds))
    assert cut_back(res, bounds) is None


# The model dropped sentence 1 and gave sentence 0 an inner period: every row looks at
# sentence 0, so the second segment would be the neighbor's English.
CARRIED = AttentionResult(
    "I call you now today. Yes.",
    SRC,
    ["▁I", "▁call", "▁you", "▁now", "▁today", ".", "▁Yes", "."],
    _rows([0] * 8, 6, [0, 3, 6]),
)


def test_a_segment_carried_by_its_neighbor_fails() -> None:
    assert cut_back(CARRIED, [0, 3, 6]) is None


def test_a_carried_segment_is_recorded_as_a_failed_cut_and_falls_back() -> None:
    paras = {("story:y", 0): ["Ik bel .", "Hij komt ."]}
    items = [_item("story:y:1", "Hij komt .", "story:y", 1)]
    engine = FakeEngine(CARRIED)
    rows = run_setting(engine, items, paras, SETTINGS["ctx-prev"])
    assert rows[0]["mt"] == "HIJ KOMT ."
    assert rows[0]["cut_ok"] is False
    assert engine.alone == [["Hij komt ."]]


class NoCutEngine(SplitEngine):
    """Like :class:`SplitEngine`, but the context English has no sentence mark to cut at."""

    def translate_pieces(
        self, pieces: list[list[str]], options: object = OPTS
    ) -> list[AttentionResult]:
        out = super().translate_pieces(pieces, options)
        return [
            AttentionResult(
                r.translation, r.source, [t.rstrip(".") or "▁" for t in r.target], r.attention
            )
            for r in out
        ]


def test_a_paragraph_that_cannot_be_cut_translates_only_its_items_alone() -> None:
    item = _item("story:x:1", DOC[1], "story:x", 1)
    engine = NoCutEngine()
    rows = run_setting(engine, [item], PARAS, SETTINGS["ctx-para"])
    assert len(engine.pieces) == 1
    assert engine.alone == [[DOC[1]]]
    assert rows[0]["en"] == DOC[1].upper()
    assert rows[0]["cut_ok"] is False


def test_the_run_record_says_what_the_time_covers(tmp_path: Path) -> None:
    timing = {}
    for name in ("baseline", "ctx-prev", "ctx-para"):
        write_run(tmp_path / name, SETTINGS[name], "build", [], total_s=0.0, meta={})
        timing[name] = json.loads((tmp_path / name / "run-build.json").read_text())["timing"]
    assert "alone" in timing["baseline"]
    assert "whole paragraph" in timing["ctx-para"]
    assert len(set(timing.values())) == 3


class RepeatingEngine(SplitEngine):
    """A :class:`SplitEngine` whose context English says ``repeat`` twice (so ``plausible``
    rejects it) while the cut still works; translated alone with ``fixed_by`` it is fine."""

    def __init__(self, repeat: str, fixed_by: object) -> None:
        super().__init__()
        self.repeat = repeat
        self.fixed_by = fixed_by

    def translate_pieces(
        self, pieces: list[list[str]], options: object = OPTS
    ) -> list[AttentionResult]:
        self.pieces.append(pieces)
        out = []
        for src in pieces:
            bounds = [0] + [i + 1 for i, p in enumerate(src) if p.endswith(".")]
            tgt: list[str] = []
            looks: list[int] = []
            for k in range(len(bounds) - 1):
                seg = [p.upper() for p in src[bounds[k] : bounds[k + 1]]]
                if " ".join(src[bounds[k] : bounds[k + 1]]).replace("\u2581", "") == self.repeat:
                    seg = seg * 2
                tgt += seg
                looks += [k] * len(seg)
            out.append(AttentionResult("", src, tgt, _rows(looks, len(src), bounds, 1.0)))
        return out


def test_a_rescued_context_row_is_not_a_cut() -> None:
    rescue = SETTINGS["rescue"].rescue
    setting = dataclasses.replace(SETTINGS["ctx-prev"], rescue=rescue)
    items = [_item(f"story:x:{k}", s, "story:x", k) for k, s in enumerate(DOC)]
    engine = RepeatingEngine(DOC[1], fixed_by=rescue)
    rows = run_setting(engine, items, PARAS, setting)
    assert [r["en"] for r in rows] == ["IK BEL OP.", "HIJ KOMT MORGEN.", "WIJ ETEN SAMEN."]
    assert [r["rescued"] for r in rows] == [False, True, False]
    assert [r["cut_ok"] for r in rows] == [None, False, True]
    assert rows[1]["mt_first"] == "HIJ KOMT MORGEN. HIJ KOMT MORGEN."
    assert engine.alone[-1] == [DOC[1]]
