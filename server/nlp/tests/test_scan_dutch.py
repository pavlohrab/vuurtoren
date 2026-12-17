"""The Dutch gate, the gated repairs and the flags of a scanned page (``scan_dutch``)."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from scan_helpers import dictionary, line, page

from vuurtoren_nlp.scan_dutch import (
    Repair,
    Thresholds,
    clear_caches,
    flags_of,
    listed,
    real,
    repair,
)
from vuurtoren_nlp.scan_layout import Para, build_lines, words_of

TH = Thresholds(repair=0.50, low=0.40, number=0.50)


def para(*lines: str | tuple[str, float]) -> Para:
    """One paragraph, a printed line per argument (``(text, conf)`` for another confidence)."""
    built = []
    for i, ln in enumerate(lines):
        text, conf = (ln, 0.9) if isinstance(ln, str) else ln
        built.append(line(text, 100, 500 + 45 * i, block=0, line=i, conf=conf))
    return Para(sorted(build_lines(words_of(page(*built))), key=lambda ln: ln.y0))


def repaired(*lines: str | tuple[str, float]) -> tuple[list[str], list[Repair], Para]:
    p = para(*lines)
    log: list[Repair] = []
    repair(p, log, max(ln.x1 for ln in p.lines), TH)
    return [t.t for t in p.tokens], log, p


def test_short_wordfreq_words_need_the_dictionary(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"hij"})
    assert not listed("hj")
    assert not listed("zjn")
    assert not listed("eén")
    assert listed("hij")


def test_a_compound_only_word_is_not_safe(monkeypatch: pytest.MonkeyPatch) -> None:
    # "tockomst" passes the gate only as a compound ("toc" + "komst"): never repaired without
    # asking, even at a high confidence
    dictionary(monkeypatch, {"toekomst", "de"})
    assert real("tockomst") and not listed("tockomst")
    tokens, log, p = repaired(("de tockomst", 0.9))
    assert tokens == ["de", "tockomst"]
    assert [(f.reason, f.suggestions) for f in flags_of(p, TH)] == [("unknown", ["toekomst"])]
    assert all(not r.auto for r in log)


def test_living_endings_are_words(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"rottig"})
    assert real("rottigheid")


def test_a_word_broken_at_the_line_end_is_joined(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"problemen", "voordat", "meteen", "voor", "dat", "met", "een"})
    tokens, _, _ = repaired("Het zijn de proble", "men. En verder")
    assert tokens == ["Het", "zijn", "de", "problemen.", "En", "verder"]
    tokens, _, _ = repaired("Hij ging naar huis voor", "dat het donker werd")
    assert tokens[4:6] == ["voor", "dat"]
    tokens, _, p = repaired("Zij kwam later met", "een grote tas")
    assert tokens[3:5] == ["met", "een"]
    assert [(f.token.t, f.reason, f.suggestions) for f in flags_of(p, TH)] == [
        ("met", "hyphen", ["meteen"])
    ]


def test_a_lost_space_is_put_back(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"ik", "voor", "de", "het"})
    tokens, _, _ = repaired("Dat was ikvoor de deur")
    assert tokens == ["Dat", "was", "ik voor", "de", "deur"]
    tokens, _, p = repaired("Het spiegelijs ligt daar")
    assert tokens[1] == "spiegelijs"
    assert [(f.token.t, f.reason) for f in flags_of(p, TH)] == [("spiegelijs", "unknown")]


def test_zero_and_o(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"zoveelste", "van", "de"})
    tokens, _, _ = repaired("Het is de z0veelste keer")
    assert tokens[3] == "zoveelste"
    tokens, _, _ = repaired("Het waren er 3o in de zaal")
    assert tokens[3] == "30"
    tokens, _, p = repaired("Het is 1van de dingen")
    assert tokens[2] == "1van"
    assert [(f.token.t, f.reason) for f in flags_of(p, TH)] == [("1van", "unknown")]


def test_a_capital_inside_a_word(monkeypatch: pytest.MonkeyPatch) -> None:
    # The plan names "PostNL"; wordfreq lists "postnl" at Zipf 3.6, so the ported rule lowers
    # it. "VriendenLoterij" (ocr-rules.md's other example, Zipf 2.5) stays.
    dictionary(monkeypatch, {"voor", "de", "het"})
    tokens, _, _ = repaired("Het is voOr de kinderen")
    assert tokens[2] == "voor"
    tokens, _, _ = repaired("Het geld van de VriendenLoterij komt")
    assert tokens[4] == "VriendenLoterij"


def test_marks(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"die", "egoïsme", "nu", "is", "het", "de"})
    tokens, _, _ = repaired("Het is dđie man")
    assert tokens[2] == "die"
    tokens, log, _ = repaired(("Het is egoisme", 0.30))
    assert tokens[2] == "egoïsme"
    assert [(r.before, r.after, r.auto) for r in log] == [("egoisme", "egoïsme", True)]
    tokens, _, _ = repaired("Het is nú de tijd")
    assert tokens[2] == "nú"


def test_a_lost_capital_at_the_start(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"ik", "heb", "iets", "het", "is", "anders", "klaar"})
    tokens, _, _ = repaired("k heb het gezien")
    assert tokens[:2] == ["Ik", "heb"]
    tokens, _, _ = repaired("Het is klaar. lets anders")
    assert tokens[3] == "Iets"


def test_letter_confusion_needs_the_confidence(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"schrijven", "wil", "ik"})
    tokens, _, _ = repaired(("Ik wil sehrijven", 0.8))
    assert tokens[2] == "schrijven"
    tokens, _, p = repaired(("Ik wil sehrijven", 0.45))
    assert tokens[2] == "sehrijven"
    flags = flags_of(p, TH)
    assert [(f.token.t, f.reason) for f in flags] == [("sehrijven", "unknown")]
    assert flags[0].suggestions[0] == "schrijven"


def test_a_lost_opening_bracket(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"het", "is", "gestegen"})
    tokens, _, _ = repaired("Het is gestegen 3%) dit jaar")
    assert tokens[3] == "(3%)"


def test_number_and_jarig(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"de", "jarige", "vrouw"})
    tokens, _, _ = repaired("Het is de 39jarige vrouw")
    assert tokens[3] == "39-jarige"


RIGHT_TEXT = (
    "De man en de vrouw gaan samen naar het grote huis aan de rand van de stad waar zij elke "
    "dag in de tuin werken met hun twee kleine kinderen"
)


def test_a_right_word_is_never_changed(monkeypatch: pytest.MonkeyPatch) -> None:
    right = RIGHT_TEXT.split()
    assert len(right) == 30
    dictionary(monkeypatch, {w.lower() for w in right})
    lines = [" ".join(right[i : i + 6]) for i in range(0, 30, 6)]
    tokens, log, _ = repaired(*lines)
    assert tokens == right
    assert log == []


def test_low_numbers_and_known_words_are_flagged_low(monkeypatch: pytest.MonkeyPatch) -> None:
    dictionary(monkeypatch, {"huis", "het"})
    for text, conf, flagged in (("12", 0.45, True), ("huis", 0.35, True), ("huis", 0.45, False)):
        _, _, p = repaired(("Het", 0.9), (text, conf))
        flags = [(f.token.t, f.reason) for f in flags_of(p, TH)]
        assert flags == ([(text, "low")] if flagged else []), (text, conf)


@pytest.fixture
def no_dictionary(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[None]:
    """No dictionary pack installed: the gate has only wordfreq and simplemma."""
    from vuurtoren_nlp.lexicon import get_lexicon

    monkeypatch.setenv("VUURTOREN_DICT_PATH", str(tmp_path / "absent.sqlite"))
    get_lexicon.cache_clear()
    clear_caches()
    yield
    get_lexicon.cache_clear()
    clear_caches()


MARKED = ["geïnteresseerd", "financiële", "reünie", "België", "café", "ruïne", "één"]


@pytest.mark.usefixtures("no_dictionary")
@pytest.mark.parametrize("word", MARKED)
def test_marked_words_without_the_dictionary(word: str) -> None:
    assert listed(word.lower())
    tokens, log, p = repaired(f"de {word} is", "hier")
    assert tokens == ["de", word, "is", "hier"]
    assert log == []
    assert flags_of(p, TH) == []


@pytest.mark.usefixtures("no_dictionary")
def test_a_wrong_mark_without_the_dictionary() -> None:
    assert not listed("eén")
    tokens, log, p = repaired("er was eén keer")
    assert tokens[2] == "één"


@pytest.mark.usefixtures("no_dictionary")
def test_a_stray_mark_without_the_dictionary_is_a_suggestion() -> None:
    tokens, log, p = repaired("Het is hiër nu")
    assert tokens == ["Het", "is", "hiër", "nu"]
    assert [(f.reason, f.suggestions) for f in flags_of(p, TH)] == [("unknown", ["hier"])]
    assert all(not r.auto for r in log)


def test_a_pack_install_drops_the_gate_answers(monkeypatch: pytest.MonkeyPatch) -> None:
    from vuurtoren_nlp import scan_dutch
    from vuurtoren_nlp.routes import text

    words: set[str] = set()
    monkeypatch.setattr(scan_dutch, "_in_dictionary", lambda w: w in words)
    monkeypatch.setattr(scan_dutch, "_has_dictionary", lambda: True)
    assert not listed("zwqplonk") and not real("zwqplonk")
    words.add("zwqplonk")  # a newer dictionary pack
    text._drop_data_caches()
    assert listed("zwqplonk") and real("zwqplonk")
