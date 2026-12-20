"""The nine detectors measured for 0.4.7, called directly (Task 1.2 registers the ones that pass).

Own sentences only, never corpus sentences. Each detector: what it marks, and a tempting sentence
it leaves alone.
"""

import sys
from functools import cache
from pathlib import Path

import pytest

from vuurtoren_nlp import grammar as g
from vuurtoren_nlp.pipeline import analyze_texts

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))


@cache
def marked(name: str, text: str) -> tuple[tuple[str, ...], ...]:
    """The words of each hit of detector ``name`` in ``text``."""
    (analysis,) = analyze_texts("nl", [text])
    detector = getattr(g, name)
    return tuple(
        tuple(analysis.tokens[i].text for i in h.tokens)
        for s in g.split_sentences(analysis)
        for h in detector(s)
    )


@pytest.mark.parametrize(
    "low",
    ["twee", "één", "zeventien", "twintig", "drieëntwintig", "honderd", "tweeduizend", "nul"],
)
def test_number_words(low: str) -> None:
    assert g._is_number_word(low)


@pytest.mark.parametrize("low", ["een", "en", "tienen", "zesje", "3", "dertigers", "twaalfen"])
def test_not_number_words(low: str) -> None:
    assert not g._is_number_word(low)


@pytest.mark.parametrize("low", ["eerste", "tweede", "derde", "achtste", "twintigste", "tiende"])
def test_ordinal_words(low: str) -> None:
    assert g._is_ordinal_word(low)


@pytest.mark.parametrize("low", ["laatste", "beste", "eende", "zevenen", "volgende"])
def test_not_ordinal_words(low: str) -> None:
    assert not g._is_ordinal_word(low)


POSITIVE = [
    ("detect_personal_pronoun", "Wij wonen in Utrecht.", ("Wij",)),
    ("detect_personal_pronoun", "Morgen fietst hij naar zijn werk.", ("hij",)),
    ("detect_numbers", "Ik heb drie katten.", ("drie",)),
    ("detect_numbers", "Zij woont op de tweede verdieping.", ("tweede",)),
    ("detect_dates_time", "De les begint om half negen.", ("om", "half", "negen")),
    ("detect_dates_time", "Op dinsdag zwem ik.", ("Op", "dinsdag")),
    ("detect_dates_time", "Ik lees 's avonds een boek.", ("'s", "avonds")),
    ("detect_present_tense", "Mijn broer woont in Gent.", ("woont",)),
    ("detect_present_tense", "Mijn ouders werken in een school.", ("werken",)),
    ("detect_preposition", "Het boek ligt op de tafel.", ("op",)),
    ("detect_indefinite", "Niemand weet het antwoord.", ("Niemand",)),
    ("detect_indefinite", "Ik heb iets gekocht.", ("iets",)),
    ("detect_adverb", "Ik zwem graag in de zee.", ("graag",)),
    ("detect_adverb", "Hij rijdt snel naar huis.", ("snel",)),
    ("detect_infinitive_noun", "Zwemmen is gezond.", ("Zwemmen",)),
    ("detect_infinitive_noun", "Ze houdt van het lezen.", ("het", "lezen")),
]

NEGATIVE = [
    ("detect_personal_pronoun", "Het is leuk om te zwemmen."),
    ("detect_numbers", "Ik heb 3 katten."),
    ("detect_numbers", "Een man loopt over straat."),
    ("detect_dates_time", "Ik heb om 9 uur een afspraak."),
    ("detect_dates_time", "We wachten twee uur op de bus."),
    ("detect_present_tense", "Ik heb hem gezien."),
    ("detect_present_tense", "Kom hier!"),
    ("detect_preposition", "Daar denk ik niet aan."),
    ("detect_indefinite", "Dit is mijn fiets."),
    ("detect_adverb", "Het huis is groot."),
    ("detect_infinitive_noun", "Ik wil morgen zwemmen."),
    ("detect_infinitive_noun", "We zijn aan het eten."),
]


@pytest.mark.parametrize(("name", "text", "words"), POSITIVE)
def test_marks(name: str, text: str, words: tuple[str, ...]) -> None:
    assert words in marked(name, text), marked(name, text)


@pytest.mark.parametrize(("name", "text"), NEGATIVE)
def test_leaves_alone(name: str, text: str) -> None:
    assert marked(name, text) == ()


def test_every_hit_has_its_topic_and_a_note() -> None:
    topics = {
        "detect_personal_pronoun": "personal-pronouns",
        "detect_numbers": "numbers",
        "detect_dates_time": "dates-and-time",
        "detect_present_tense": "present-tense",
        "detect_preposition": "prepositions",
        "detect_indefinite": "indefinite-pronouns",
        "detect_adverb": "adverbs",
        "detect_infinitive_noun": "infinitive-as-noun",
    }
    for name, text, _ in POSITIVE:
        (analysis,) = analyze_texts("nl", [text])
        hits = [h for s in g.split_sentences(analysis) for h in getattr(g, name)(s)]
        assert hits and all(h.topic == topics[name] and h.note for h in hits), (name, text)
        assert all("—" not in h.note for h in hits)


NOTES = [
    (
        "detect_personal_pronoun",
        "Wij wonen in Utrecht.",
        "«Wij» is the subject of the verb «wonen».",
    ),
    ("detect_personal_pronoun", "Hij is ziek.", "«Hij» is the subject of the verb «is»."),
    (
        "detect_numbers",
        "Zij woont op de tweede verdieping.",
        "«tweede» is an ordinal number, like “first” or “second”.",
    ),
    (
        "detect_present_tense",
        "Mijn broer woont in Gent.",
        "«woont» is the present tense of «wonen», in the form that goes with the subject «broer».",
    ),
    (
        "detect_indefinite",
        "Niemand weet het antwoord.",
        "«Niemand» refers to people or things without saying exactly which.",
    ),
    (
        "detect_adverb",
        "Hij rijdt snel naar huis.",
        "«snel» is an adjective used as an adverb, so it takes no -e.",
    ),
]


@pytest.mark.parametrize(("name", "text", "note"), NOTES)
def test_notes(name: str, text: str, note: str) -> None:
    (analysis,) = analyze_texts("nl", [text])
    notes = [h.note for s in g.split_sentences(analysis) for h in getattr(g, name)(s)]
    assert note in notes, notes


def test_sample_script_excludes_judged_sentences_by_text(tmp_path: Path) -> None:
    import sample_detector_hits as sdh

    judged = tmp_path / "judged.txt"
    judged.write_text(
        "### numbers: hits 3\n"
        " 1. Ik heb [drie]  katten.   | ['NUM'] ['drie']\n"
        "12. [Wij] wonen hier.   | ['PRON'] ['wij']\n",
        encoding="utf-8",
    )
    texts = sdh.excluded_texts([judged, tmp_path / "missing.txt"])
    assert texts == {"ik heb drie katten.", "wij wonen hier."}
    assert sdh.normalize("  IK heb\tdrie katten. ") in texts


def test_sample_script_brackets_marked_words() -> None:
    import sample_detector_hits as sdh

    text = "De les begint om half negen."
    (analysis,) = analyze_texts("nl", [text])
    assert sdh.bracket(text, analysis, [(3, 4, 5)]) == "De les begint [om half negen]."
