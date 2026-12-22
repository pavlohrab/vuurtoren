"""Text and lexicon: analysis, glosses, entries, translation, practice data and grammar."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Any

from fastapi import APIRouter, Query

from vuurtoren_nlp import analyzer, lexicon, packs, scan_dutch, translate
from vuurtoren_nlp.detect import detect
from vuurtoren_nlp.dictionary import Dictionary, DictionaryMissingError
from vuurtoren_nlp.dictionary import default_db_path as default_dictionary_path
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.grammar import detect_grammar
from vuurtoren_nlp.grammar_examples import GrammarExamples
from vuurtoren_nlp.levels import POS_KAIKKI, word_level
from vuurtoren_nlp.models import (
    GRAMMAR_EXAMPLE_DEFAULT,
    GRAMMAR_EXAMPLE_LIMIT,
    MT_MAX_TOTAL_CHARS,
    AlignedText,
    AlignRequest,
    AnalyzeRequest,
    AnalyzeTermsRequest,
    Detection,
    DetectRequest,
    EntryRequest,
    ExampleSentence,
    FormsRequest,
    GlossEntry,
    GlossRequest,
    GrammarExample,
    GrammarHit,
    GrammarRequest,
    LevelsRequest,
    PairedText,
    PairRequest,
    SentencesRequest,
    SimilarRequest,
    TermAnalysis,
    TextAnalysis,
    TranslateRequest,
    Translation,
    WordForms,
)
from vuurtoren_nlp.pipeline import analyze_terms, analyze_texts
from vuurtoren_nlp.routes._common import check_total
from vuurtoren_nlp.sentences import SentencesMissingError, SentenceStore
from vuurtoren_nlp.sentences import default_db_path as default_sentences_path
from vuurtoren_nlp.similar import SimilarMissingError, SimilarService
from vuurtoren_nlp.translate import translate_texts
from vuurtoren_nlp.wordforms import WordFormsMissingError, WordFormsStore

router = APIRouter()


@router.post("/analyze/text")
def analyze_text_endpoint(req: AnalyzeRequest) -> list[TextAnalysis]:
    check_total(req.texts)
    version = analyzer.analyzer_version()
    return [
        a.model_copy(update={"analyzerVersion": version})
        for a in analyze_texts(req.lang, req.texts)
    ]


@router.post("/analyze/terms")
def analyze_terms_endpoint(req: AnalyzeTermsRequest) -> list[TermAnalysis]:
    check_total(req.texts)
    return analyze_terms(req.lang, req.texts)


@router.post("/detect")
def detect_endpoint(req: DetectRequest) -> list[Detection]:
    check_total(req.texts)
    return detect(req.texts)


@lru_cache(maxsize=1)
def _dictionary() -> Dictionary:
    return Dictionary()


@router.post("/gloss", response_model_exclude_unset=True)
def gloss_endpoint(req: GlossRequest) -> dict[str, list[GlossEntry]]:
    """Short English glosses (Wiktionary/Kaikki) for Dutch words.

    Words without an entry are analysed as compounds: the entry then has ``compound: true`` and
    ``parts``. ``compound``/``parts`` are omitted for ordinary entries.
    """
    try:
        entries = _dictionary().lookup(req.words)
    except DictionaryMissingError as e:
        raise ServiceError(503, str(e)) from e
    return {w: [GlossEntry(**e) for e in es] for w, es in entries.items()}


@router.post("/entry")
def entry_endpoint(req: EntryRequest) -> dict[str, Any]:
    """Everything the word card shows about one word: meanings with examples, the forms table,
    synonyms and antonyms, the separable family and base verb, a recording's file name
    (dictionary v2; older packs answer with less). A form finds its lemma ("doet" -> doen)."""
    try:
        result = _dictionary().entry(req.word, req.pos)
    except DictionaryMissingError as e:
        raise ServiceError(503, str(e)) from e
    # A rough level per entry (NT2Lex), shown as "about A2".
    for e in result["entries"]:
        level = word_level(result["word"], e["pos"])
        if level:
            e["level"] = level
    # Verbs: the perfect tense's helper (hebben / zijn / both), as /forms resolves it.
    verbs = [e for e in result["entries"] if e["pos"] == "verb"]
    if verbs:
        try:
            store = WordFormsStore(default_dictionary_path(), default_sentences_path())
            aux = store.lookup([(result["word"], "VERB")]).get(result["word"], {}).get("aux")
        except WordFormsMissingError:
            aux = None
        if aux:
            for e in verbs:
                e.setdefault("forms", {})["aux"] = aux
    return result


@router.post("/levels")
def levels_endpoint(req: LevelsRequest) -> dict[str, str]:
    """A rough CEFR level (A1–C1, from NT2Lex) per lemma that has one: ``{lemma: level}``.
    Lemmas NT2Lex doesn't have are left out. Used for a text's rough level."""
    out: dict[str, str] = {}
    for item in req.lemmas:
        level = word_level(item.lemma, POS_KAIKKI.get(item.pos))
        if level:
            out[item.lemma] = level
    return out


@router.post("/translate/align")
def align_endpoint(req: AlignRequest) -> list[AlignedText]:
    """Translate texts (or take the given English) and give the English of the given words: the
    in-context meaning of a word the dictionary does not know (see :mod:`vuurtoren_nlp.align`).
    503 without the model."""
    check_total(
        [it.text for it in req.items] + [it.translation or "" for it in req.items],
        MT_MAX_TOTAL_CHARS,
    )
    items = [(it.text, list(it.spans)) for it in req.items]
    given = [it.translation for it in req.items]
    return [AlignedText(**t) for t in translate.align_texts(req.source, req.target, items, given)]


@router.post("/translate/pairs")
def pairs_endpoint(req: PairRequest) -> list[PairedText]:
    """Translate sentences (or take the given English) and pair their words with the English
    words, for the side-by-side reader (see :mod:`vuurtoren_nlp.pairs`). 503 without the model."""
    check_total(
        [it.text for it in req.items] + [it.translation or "" for it in req.items],
        MT_MAX_TOTAL_CHARS,
    )
    items = [(it.text, list(it.spans), list(it.joins), it.translation) for it in req.items]
    return [PairedText(**t) for t in translate.pair_texts(req.source, req.target, items)]


@router.post("/translate")
def translate_endpoint(req: TranslateRequest) -> list[Translation]:
    """Offline Dutch -> English machine translation (OPUS-MT on CTranslate2).

    Texts should be sentences or short paragraphs. ``context`` is accepted but currently has no
    effect. 503 if the model has not been fetched (``scripts/fetch_mt_model.py``).
    """
    check_total(req.texts, MT_MAX_TOTAL_CHARS)
    return [Translation(**t) for t in translate_texts(req.source, req.target, req.texts)]


# --------------------------------------------------------------------------- practice data
# Stores are created per request (cheap: they only check the files) and the expensive parts are
# cached inside them / below, so that a data file built after startup is picked up without a
# restart and a missing file gives a 503 with build instructions rather than a crash.


@lru_cache(maxsize=1)
def _similar_service() -> SimilarService:
    return SimilarService(default_dictionary_path())


def _drop_data_caches() -> None:
    """After a data pack update: forget everything that holds the old files."""
    _dictionary.cache_clear()
    _similar_service.cache_clear()
    lexicon.get_lexicon.cache_clear()
    scan_dutch.clear_caches()
    translate.reset_engine()
    analyzer.reset()


packs.on_installed(_drop_data_caches)


@router.post("/forms", response_model_exclude_none=True)
def forms_endpoint(req: FormsRequest) -> dict[str, WordForms]:
    """Morphology (Wiktionary) for form exercises: ``{lemma: WordForms}``.

    Unknown lemmas and POS without morphology map to ``{}``. 503 if the dictionary DB is missing
    or too old (rebuild it with ``scripts/build_dictionary.py``).
    """
    try:
        store = WordFormsStore(default_dictionary_path(), default_sentences_path())
    except WordFormsMissingError as e:
        raise ServiceError(503, str(e)) from e
    found = store.lookup((p.lemma, p.pos) for p in req.lemmas)
    return {lemma: WordForms(**data) for lemma, data in found.items()}


@router.post("/sentences")
def sentences_endpoint(req: SentencesRequest) -> dict[str, list[ExampleSentence]]:
    """Tatoeba example sentences with English translations: ``{lemma: [ExampleSentence]}``.

    Shortest / commonest-vocabulary sentences first. 503 if the sentence DB has not been built
    (``scripts/build_sentences.py``).
    """
    try:
        found = SentenceStore(default_sentences_path()).lookup(req.lemmas, req.limit, req.maxWords)
    except SentencesMissingError as e:
        raise ServiceError(503, str(e)) from e
    return {lemma: [ExampleSentence(**s) for s in sents] for lemma, sents in found.items()}


@router.post("/similar")
def similar_endpoint(req: SimilarRequest) -> dict[str, list[str]]:
    """Distractor lemmas (same POS, similar frequency, related but not synonyms).

    The first request builds the similarity index (a few seconds). 503 if the dictionary DB is
    missing. Words without a vector map to ``[]``.
    """
    try:
        return _similar_service().lookup(((w.lemma, w.pos) for w in req.words), req.k)
    except SimilarMissingError as e:
        raise ServiceError(503, str(e)) from e


# --------------------------------------------------------------------------------- grammar


@router.post("/grammar")
def grammar_endpoint(req: GrammarRequest) -> list[list[GrammarHit]]:
    """Grammar constructions found in each text (rule-based, see :mod:`vuurtoren_nlp.grammar`).

    One list of hits per input text, in text order. ``tokens`` index the tokens that
    ``/analyze/text`` returns for the same text; ``start``/``end`` give the sentence span, so
    the hits can also be mapped onto an analysis made elsewhere.
    """
    check_total(req.texts)
    return [
        detect_grammar(t, a)
        for t, a in zip(req.texts, analyze_texts(req.lang, req.texts), strict=True)
    ]


@router.get("/grammar/examples")
def grammar_examples_endpoint(
    topic: Annotated[str, Query(pattern="^[a-z][a-z0-9-]{0,60}$")],
    limit: Annotated[int, Query(ge=1, le=GRAMMAR_EXAMPLE_LIMIT)] = GRAMMAR_EXAMPLE_DEFAULT,
) -> list[GrammarExample]:
    """Tatoeba sentences in which the detector for ``topic`` fired (scanned lazily and cached).

    Topics without a detector give ``[]``. A rare topic may return fewer than ``limit`` on the
    first request (the scan has a time budget); asking again continues the scan. 503 if the
    sentence DB has not been built.
    """
    path = default_sentences_path()
    if not path.is_file():
        raise ServiceError(
            503,
            f"Sentence database not found at {path}. "
            "Build it once with: uv run python scripts/build_sentences.py",
        )
    return [GrammarExample(**e) for e in GrammarExamples(path).examples(topic, limit)]
