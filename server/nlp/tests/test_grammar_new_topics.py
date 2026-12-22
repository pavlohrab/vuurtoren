"""The eight detectors added in 0.4.8, called directly.

Own sentences only, never corpus sentences. Each detector: what it marks, and a tempting sentence
it leaves alone.
"""

import sys
from functools import cache
from pathlib import Path

import pytest

from vuurtoren_nlp import grammar as g
from vuurtoren_nlp.models import SyntaxParse, Token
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
    ("detect_numbers", "Ik heb drieëntwintig boeken.", "«drieëntwintig» is the number 23."),
    ("detect_dates_time", "Ik kom om half vier.", "«om half vier» is 3:30."),
    ("detect_dates_time", "Ik werk elke dag om kwart over twee.", "«om kwart over twee» is 2:15."),
    (
        "detect_dates_time",
        "Op maandag werk ik.",
        "«maandag» is a day, written with a small letter.",
    ),
    ("detect_dates_time", "Hij komt op vijf mei.", "«op vijf mei» is a date, with the day first."),
    ("detect_dates_time", "Hij komt 's avonds.", "«'s avonds» means “in the evening”."),
    ("detect_adverb", "Wij gaan ook.", "«ook» is an adverb, so it never takes an ending."),
    (
        "detect_indefinite",
        "Alle mannen lachen.",
        "«Alle» goes with «mannen» and says how many are meant.",
    ),
    (
        "detect_present_tense",
        "Jan en Piet wonen hier.",
        "«wonen» is the present tense of «wonen», "
        "in the form that goes with the subject «Jan en Piet».",
    ),
    (
        "detect_personal_pronoun",
        "Wij wonen in Utrecht.",
        "«Wij» is the subject of the verb «wonen».",
    ),
    ("detect_personal_pronoun", "Hij is ziek.", "«Hij» is the subject of the verb «is»."),
    ("detect_personal_pronoun", "Het is een koe.", "«Het» is the subject of the verb «is»."),
    (
        "detect_personal_pronoun",
        "Kan ik met Pedro spreken?",
        "«ik» is the subject of the verb «Kan».",
    ),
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


def tok(
    i: int, text: str, pos: str, dep: str, head: int, lemma: str = "", morph: str = ""
) -> Token:
    """A token of a hand-built parse: the parser need not agree for the rule to be checked."""
    return Token(
        i=i,
        text=text,
        lemma=lemma or text.lower(),
        pos=pos,
        morph=morph,
        dep=dep,
        head=head,
        sent=0,
        start=0,
        end=0,
        is_word=pos not in {"PUNCT", "SYM"},
        is_propn=False,
        is_num=False,
    )


def sentence(*toks: Token) -> g.Sentence:
    return g.Sentence(list(toks), {t.i: t for t in toks})


@pytest.mark.parametrize("word", ["👍", "😀", "42", "!"])
def test_adverbs_skip_tokens_that_are_not_words(word: str) -> None:
    # The parser may tag an emoji or a digit ADJ/advmod under a verb ("Hij komt 👍").
    s = sentence(
        tok(0, "Hij", "PRON", "nsubj", 1),
        tok(1, "komt", "VERB", "ROOT", 1, "komen", "Number=Sing|Tense=Pres|VerbForm=Fin"),
        tok(2, word, "ADJ", "advmod", 1, morph="Degree=Pos"),
    )
    assert list(g.detect_adverb(s)) == []
    s_ok = sentence(
        tok(0, "Hij", "PRON", "nsubj", 1),
        tok(1, "rijdt", "VERB", "ROOT", 1, "rijden", "Number=Sing|Tense=Pres|VerbForm=Fin"),
        tok(2, "snel", "ADJ", "advmod", 1, morph="Degree=Pos"),
    )
    assert [h.tokens for h in g.detect_adverb(s_ok)] == [(2,)]


def test_infinitive_as_noun_rejects_a_plural_noun_subject() -> None:
    # "Flikken zijn …": a plural verb, so «Flikken» is the plural of a noun (flik), not an
    # infinitive; an infinitive as subject takes a singular verb ("Zwemmen is gezond").
    plural = sentence(
        tok(0, "Flikken", "VERB", "nsubj", 1, "flikken", "VerbForm=Inf"),
        tok(1, "zijn", "AUX", "ROOT", 1, "zijn", "Number=Plur|Tense=Pres|VerbForm=Fin"),
        tok(2, "overal", "ADV", "advmod", 1),
    )
    assert list(g.detect_infinitive_noun(plural)) == []
    singular = sentence(
        tok(0, "Zwemmen", "VERB", "nsubj", 2, "zwemmen", "VerbForm=Inf"),
        tok(1, "is", "AUX", "cop", 2, "zijn", "Number=Sing|Tense=Pres|VerbForm=Fin"),
        tok(2, "gezond", "ADJ", "ROOT", 2, morph="Degree=Pos"),
    )
    assert [h.tokens for h in g.detect_infinitive_noun(singular)] == [(0,)]


class _Lexicon:
    """A dictionary that knows «flikken» as the plural of the noun «flik»."""

    available = True

    def lemmas(self, form: str, pos: str) -> tuple[str, ...]:
        return ("flik",) if (form.lower(), pos) == ("flikken", "NOUN") else ()


def _bang_voor(word: str, *before: Token, syn: SyntaxParse | None = None) -> g.Sentence:
    n = len(before)
    last = tok(4 + n, word, "VERB", "obl", 2, word, "VerbForm=Inf")
    return sentence(
        tok(0, "Ik", "PRON", "nsubj", 2),
        tok(1, "ben", "AUX", "cop", 2, "zijn", "Number=Sing|Tense=Pres|VerbForm=Fin"),
        tok(2, "bang", "ADJ", "ROOT", 2, morph="Degree=Pos"),
        tok(3, "voor", "ADP", "case", 4 + n),
        *before,
        last.model_copy(update={"syn": syn}),
    )


PLURAL_NOUN = SyntaxParse(pos="NOUN", morph="Number=Plur", dep="obl", head=2, lemma="flik")


def test_infinitive_as_noun_rejects_what_the_parse_reads_as_a_plural_noun() -> None:
    # SyntaxDot reads «voor flikken» as the plural of flik, where the tagger said infinitive.
    assert list(g.detect_infinitive_noun(_bang_voor("flikken", syn=PLURAL_NOUN))) == []
    verb = SyntaxParse(pos="VERB", morph="VerbForm=Inf", dep="obl", head=2, lemma="zwemmen")
    assert [h.tokens for h in g.detect_infinitive_noun(_bang_voor("zwemmen", syn=verb))] == [(4,)]
    # With «het» it is the infinitive whatever the parse says: a plural takes «de».
    het = tok(4, "het", "DET", "det", 5)
    hits = g.detect_infinitive_noun(_bang_voor("flikken", het, syn=PLURAL_NOUN))
    assert [h.tokens for h in hits] == [(4, 5)]


def test_infinitive_as_noun_rejects_a_plural_noun_subject_of_a_plural_verb() -> None:
    # "Overal liggen kleden met oud spul": kleden (rugs) is the subject of plural «liggen».
    s = sentence(
        tok(0, "Overal", "ADV", "advmod", 1),
        tok(1, "liggen", "VERB", "ROOT", 1, "liggen", "Number=Plur|Tense=Pres|VerbForm=Fin"),
        tok(2, "kleden", "VERB", "nsubj", 1, "kleden", "VerbForm=Inf"),
    )
    assert list(g.detect_infinitive_noun(s)) == []


def test_infinitive_as_noun_reads_no_dictionary(monkeypatch: pytest.MonkeyPatch) -> None:
    # Detectors use the parse and the rule lists only: detector_version() hashes nothing else.
    from vuurtoren_nlp import lexicon

    monkeypatch.setattr(lexicon, "get_lexicon", lambda: _Lexicon())
    assert [h.tokens for h in g.detect_infinitive_noun(_bang_voor("flikken"))] == [(4,)]


def _parse(text: str, rows: list[tuple[str, str, str, int, str]]) -> g.Sentence:
    """Tokens of ``text`` in order, with their offsets: (text, pos, dep, head, morph) each."""
    toks, at = [], 0
    for i, (word, pos, dep, head, morph) in enumerate(rows):
        start = text.index(word, at)
        at = start + len(word)
        toks.append(
            tok(i, word, pos, dep, head, morph=morph).model_copy(update={"start": start, "end": at})
        )
    return sentence(*toks)


PRES_PLUR = "Number=Plur|Tense=Pres|VerbForm=Fin"


def test_present_tense_names_a_list_of_subjects_as_written() -> None:
    s = _parse(
        "Jan, Piet en Kees wonen hier.",
        [
            ("Jan", "PROPN", "nsubj", 5, ""),
            (",", "PUNCT", "punct", 2, ""),
            ("Piet", "PROPN", "conj", 0, ""),
            ("en", "CCONJ", "cc", 4, ""),
            ("Kees", "PROPN", "conj", 0, ""),
            ("wonen", "VERB", "ROOT", 5, PRES_PLUR),
            ("hier", "ADV", "advmod", 5, ""),
        ],
    )
    (hit,) = g.detect_present_tense(s)
    assert hit.note.endswith("with the subject «Jan, Piet en Kees».")


def test_present_tense_leaves_out_what_is_not_a_second_subject() -> None:
    # "Twee hoofden, een groot en een klein, verdwijnen": the parse joins «groot» to «hoofden».
    s = _parse(
        "Twee hoofden, een groot en een klein, verdwijnen.",
        [
            ("Twee", "NUM", "nummod", 1, ""),
            ("hoofden", "NOUN", "nsubj", 9, "Number=Plur"),
            (",", "PUNCT", "punct", 4, ""),
            ("een", "DET", "det", 4, ""),
            ("groot", "ADJ", "conj", 1, ""),
            ("en", "CCONJ", "cc", 7, ""),
            ("een", "DET", "det", 7, ""),
            ("klein", "ADJ", "conj", 4, ""),
            (",", "PUNCT", "punct", 1, ""),
            ("verdwijnen", "VERB", "ROOT", 9, PRES_PLUR),
        ],
    )
    (hit,) = g.detect_present_tense(s)
    assert hit.note.endswith("with the subject «hoofden».")


@pytest.mark.parametrize(
    ("low", "value"),
    [
        ("nul", 0),
        ("één", 1),
        ("twaalf", 12),
        ("twintig", 20),
        ("drieëntwintig", 23),
        ("honderd", 100),
        ("vijfhonderd", 500),
        ("honderdtwee", 102),
        ("tweeduizend", 2000),
        ("honderdduizend", 100_000),
        ("tweeduizendvijfhonderdeenendertig", 2531),
        ("drie miljoen".replace(" ", ""), 3_000_000),
    ],
)
def test_number_values(low: str, value: int) -> None:
    assert g._number_value(low) == value


@pytest.mark.parametrize(
    ("words", "clock"),
    [
        ("half vier", "3:30"),
        ("half een", "12:30"),
        ("kwart over twee", "2:15"),
        ("kwart voor twaalf", "11:45"),
        ("kwart voor een", "12:45"),
        ("drie uur", "3:00"),
        ("10 uur", "10:00"),
    ],
)
def test_clock_times(words: str, clock: str) -> None:
    assert g._clock(words.split()) == clock
