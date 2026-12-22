from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

Lang = Literal["nl"]

MAX_TEXT_CHARS = 200_000
"""Per-text limit of ``/analyze/text`` (characters). Longer texts are rejected with 422."""
MAX_TERM_CHARS = 500
"""Per-item limit of ``/analyze/terms``."""
MAX_TOTAL_CHARS = 2_000_000
"""Sum of all string lengths in one request; above it the API answers 413."""
MAX_ITEMS = 5000
DETECT_SAMPLE_CHARS = 400
"""``/detect`` only looks at the first this-many characters of each string (no length limit)."""

TextStr = Annotated[str, StringConstraints(max_length=MAX_TEXT_CHARS)]
TermStr = Annotated[str, StringConstraints(max_length=MAX_TERM_CHARS)]


class AnalyzeRequest(BaseModel):
    """``POST /analyze/text``: each text at most :data:`MAX_TEXT_CHARS` characters."""

    lang: Lang
    texts: list[TextStr] = Field(max_length=MAX_ITEMS)


class AnalyzeTermsRequest(BaseModel):
    """``POST /analyze/terms``: each term at most :data:`MAX_TERM_CHARS` characters."""

    lang: Lang
    texts: list[TermStr] = Field(max_length=MAX_ITEMS)


class SyntaxParse(BaseModel):
    """One word's parse for the sentence structure (SyntaxDot), on the same words as the token."""

    pos: str
    morph: str
    dep: str
    head: int
    lemma: str
    particle_of: int | None = None


class Token(BaseModel):
    """One token. ``start``/``end`` are offsets in UTF-16 code units (what JavaScript's
    ``String.slice`` uses), NOT Python code points: they differ for text with characters above
    U+FFFF (emoji, rare CJK), where each such character counts as 2."""

    i: int
    text: str
    lemma: str
    alt_lemmas: list[str] = []
    """Other plausible lemmas (model vs dictionary); the matcher tries all of them."""
    pos: str
    morph: str
    dep: str
    head: int
    sent: int
    start: int
    end: int
    is_word: bool
    is_propn: bool
    is_num: bool
    particle_of: int | None = None
    """For a detached separable particle: index of its verb."""
    zipf: float = 0.0
    """wordfreq Zipf frequency of the lemma (surface fallback): ~7 common, ~1 rare, 0 unknown."""
    unlisted: bool = False
    """A word neither the dictionary nor Dutch word frequencies know (a Greek word, a parser's
    broken piece): the app leaves it out of the new words and the coverage, like a name."""
    syn: SyntaxParse | None = None
    """The sentence-structure parse (SyntaxDot) when it is set up; the Sentence tab uses it."""


class TextAnalysis(BaseModel):
    tokens: list[Token]
    analyzerVersion: str = ""
    """Version of the analyzer that produced ``tokens`` (see :mod:`vuurtoren_nlp.analyzer`)."""


class TermAnalysis(BaseModel):
    input: str
    key: str
    """Normalised headword (citation form; NFKC, curly quotes -> ', lower, strip — see
    ``pipeline.normalize_key``). Empty if nothing usable."""
    aliases: list[str] = []
    """Alternative spellings/forms given on the card, e.g. ``ze`` for ``zij, ze``."""
    lemma: str
    """spaCy's lemma guess for the headword (informational; not used as key)."""
    pos: str
    article: str | None = None
    reflexive: bool = False
    multiword: bool = False


class DetectRequest(BaseModel):
    """``POST /detect``: strings of any length (only the first 400 characters are used)."""

    texts: list[str] = Field(max_length=MAX_ITEMS)


class Detection(BaseModel):
    lang: str | None
    confidence: float


class OutlineEntry(BaseModel):
    level: Literal[1, 2, 3]
    text: str
    char: int
    """Offset of the heading in the result text, in UTF-16 code units."""


class ExtractUrlRequest(BaseModel):
    url: str = Field(max_length=2048)


class UrlExtraction(BaseModel):
    title: str
    text: str
    url: str
    """Final URL after redirects."""
    outline: list[OutlineEntry] | None = None
    """``None`` (not sent) when the headings are unknown, so the app may guess them."""


class PdfExtraction(BaseModel):
    title: str
    text: str
    pages: int
    needs_ocr: bool
    """True when the PDF has (almost) no text layer: send it to /ocr instead."""
    outline: list[OutlineEntry] | None = None
    """The headings of a text-layer PDF; not sent for a scan (``needs_ocr``) or when unknown."""


class OcrBox(BaseModel):
    page: int
    """1-based page number."""
    x: float
    y: float
    w: float
    h: float
    """Box of the word's first line, in fractions of the page."""


class OcrFlag(BaseModel):
    """A word that may be misread: ``text[start:end]`` of the result."""

    start: int
    end: int
    word: str
    reason: str
    """``unknown`` (not a word), ``hyphen`` (joined line-end hyphenation), ``confusable``
    (rare short word next to a common reading), ``low`` (the OCR engine was unsure)."""
    conf: float
    """The OCR engine's confidence for the word, 0..1."""
    suggestions: list[str]
    """Likely intended words, best first (may be empty)."""
    box: OcrBox


class OcrReviewPage(BaseModel):
    n: int
    confidence: float
    image: str
    """Downscaled grayscale page as a WebP data URL."""
    width: int
    height: int


class OcrReview(BaseModel):
    pages: list[OcrReviewPage]
    flags: list[OcrFlag]


class OcrBlock(BaseModel):
    """A title, heading, list item or paragraph of a scan's text."""

    page: int
    """The page it starts on (a paragraph can run on to the next page)."""
    kind: Literal["title", "heading", "list", "para"]
    text: str
    offset: int
    """Where it starts in the result text, in UTF-16 code units."""
    mark: Literal["caption", "footnote", "aside"] | None = None
    """A caption, footnote or side text the layout detector found; it stays in the text."""


class LeftOutBlock(BaseModel):
    """Page furniture left out of a scan's text."""

    page: int
    reason: str
    """Why: ``header``, ``footer``, ``number`` (the layout detector), or ``head``, ``sideways``,
    ``address``, ``code``, ``label``, ``logo``, ``noise`` (the rules); ``scan_layout.REASONS``."""
    text: str
    box: OcrBox | None
    at: int
    """Where it would go back into the result text, in UTF-16 code units: the start of the
    next block on its page, else the end of the page's last block."""


class OcrResult(BaseModel):
    text: str
    confidence: float
    """Mean word confidence, 0..1."""
    pages: int
    review: OcrReview | None = None
    """Only with ``?review=true``."""
    title: str | None = None
    """The page's title when the layout found one; from ``/ocr/pages``, and from ``/ocr`` when
    the scan engine read the text's first pages."""
    outline: list[OutlineEntry] | None = None
    """From ``/ocr/pages``, and from ``/ocr`` when the scan engine read a page: the title (level
    1) and the headings (level 2), possibly none. Not sent by the other routes, so the app may
    guess them."""
    blocks: list[OcrBlock] | None = None
    """From ``/ocr/pages`` (and ``/ocr`` with the scan engine): the blocks of ``text`` in order."""
    left_out: list[LeftOutBlock] | None = None
    """From ``/ocr/pages`` (and ``/ocr`` with the scan engine): the page furniture left out of
    ``text``, in reading order."""


class ScanWord(BaseModel):
    """One word ML Kit read on the phone; the box is in fractions of the page."""

    text: str = Field(min_length=1, max_length=100)
    conf: float | None = Field(default=None, ge=0, le=1)
    """ML Kit's confidence, 0..1; ``None`` when the phone had none."""
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(ge=0, le=1)
    h: float = Field(ge=0, le=1)
    block: int = Field(ge=0)
    line: int = Field(ge=0)
    """Line index within the page."""
    region: int | None = Field(default=None, ge=0)
    """Index in the page's ``regions`` of the region that holds most of the word's box
    (``/ocr/page`` with the layout detector); ``None`` when none holds it or it did not run."""


class ScanRegion(BaseModel):
    """A region the layout detector found on a scanned page; the box is in fractions of the page."""

    label: str = Field(min_length=1, max_length=32)
    score: float = Field(ge=0, le=1)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(ge=0, le=1)
    h: float = Field(ge=0, le=1)


class ScanPage(BaseModel):
    n: int = Field(ge=1)
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    words: list[ScanWord] = Field(max_length=5000)
    engine: str | None = Field(default=None, max_length=64)
    """The server engine that read the words (``/ocr/page`` sets it); ``None`` for ML Kit's."""
    regions: list[ScanRegion] = Field(default=[], max_length=200)
    """The layout detector's regions, in its reading order; empty when it did not run."""
    layout: str | None = Field(default=None, max_length=64)
    """The layout detector that found ``regions``; ``None`` when it did not run."""


class ScanPageRead(ScanPage):
    """``/ocr/page``'s answer: the page as read, and for a photo read without a hint the picture
    it was read from."""

    image: str | None = None
    """Only without a hint: a small grayscale WebP (data URL) of the page as the engine read it,
    straightened, so the check screen can draw the boxes on it. Made in memory for the answer,
    never stored, logged or cached. Not sent back to ``/ocr/pages``."""


class OcrTextRequest(BaseModel):
    """``POST /ocr/text``: the pages of a scan as words read on the phone, never the photos."""

    lang: str = Field(default="nl", pattern="^(nl)$")
    pages: list[ScanPage] = Field(min_length=1, max_length=30)
    """At most 30, the scanner's page limit."""
    review: bool = False

    @model_validator(mode="after")
    def _distinct_pages(self) -> OcrTextRequest:
        numbers = [p.n for p in self.pages]
        if len(set(numbers)) != len(numbers):
            raise ValueError("Page numbers must differ.")
        return self


class GlossRequest(BaseModel):
    lang: Lang
    words: list[str] = Field(max_length=2000)


class EntryRequest(BaseModel):
    lang: Lang
    word: str = Field(min_length=1, max_length=100)
    pos: str | None = Field(default=None, max_length=20)
    """Prefer the entry of this part of speech (Kaikki's: verb, noun, adj …)."""


class GlossPart(BaseModel):
    part: str
    """Surface text of the compound part."""
    gloss: str | None = None
    """First full gloss of the part's dictionary entry."""


class GlossEntry(BaseModel):
    pos: str
    article: str | None = None
    """``de`` / ``het`` for nouns (``de/het`` if senses disagree)."""
    glosses: list[str]
    """Short English senses (at most 5)."""
    compound: bool = False
    """True if the word has no entry and was analysed as a compound of ``parts``.
    ``glosses`` is then one string ``"souvenir shop"``; ``pos`` and ``article`` are the
    head's."""
    origin: Literal["derivation", "compound"] | None = None
    """Set when the word has no entry and the meaning is built from its parts: ``derivation``
    (base + affix, ``woordeloos``) or ``compound`` (``souvenirwinkel``). ``glosses`` is then one
    string."""
    formed: str | None = None
    """The parts the meaning was built from, with ``origin``: ``"woord + -loos"``,
    ``"souvenir + winkel"``."""
    via: Literal["diminutive", "plural"] | None = None
    """Set when the word is a diminutive/plural of a known noun and ``glosses`` are the lemma's."""
    parts: list[GlossPart] | None = None
    """Compound parts in order (only when ``compound``)."""


MT_MAX_TEXT_CHARS = 2000
"""Per-text limit of ``/translate`` (422 above)."""
MT_MAX_TEXTS = 64
MT_MAX_TOTAL_CHARS = 20_000
"""Sum of all text lengths in one ``/translate`` request (413 above)."""


class TranslateRequest(BaseModel):
    """``POST /translate``: up to 64 texts of at most 2,000 characters (20,000 in total)."""

    source: Literal["nl"]
    target: Literal["en"]
    texts: list[Annotated[str, StringConstraints(max_length=MT_MAX_TEXT_CHARS)]] = Field(
        max_length=MT_MAX_TEXTS
    )
    context: bool = False
    """True: the texts are consecutive sentences of one document. Accepted for forward
    compatibility (context-aware engines); the offline engine translates each text on its own."""


class Translation(BaseModel):
    text: str
    """The input text, echoed."""
    translation: str
    """English translation (empty for a blank input)."""


ALIGN_MAX_SPANS = 200
"""Word spans per ``/translate/align`` text (422 above)."""


class AlignItem(BaseModel):
    text: Annotated[str, StringConstraints(max_length=MT_MAX_TEXT_CHARS)]
    spans: list[tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]] = Field(
        max_length=ALIGN_MAX_SPANS
    )
    """``[start, end)`` character ranges of words in ``text``."""
    translation: Annotated[str, StringConstraints(max_length=MT_MAX_TEXT_CHARS)] | None = None
    """An English translation to read the words' English from (forced decoding). Without it
    the offline model translates the text."""


class AlignRequest(BaseModel):
    """``POST /translate/align``: like ``/translate``, with the words to align per text."""

    source: Literal["nl"]
    target: Literal["en"]
    items: list[AlignItem] = Field(max_length=MT_MAX_TEXTS)


class AlignedWord(BaseModel):
    start: int
    end: int
    text: str | None
    """The English this word became in the translation, or None when unclear."""
    confidence: float
    """0-1; below 0.5 the English is not a reliable meaning of the word."""


class AlignedText(BaseModel):
    text: str
    translation: str
    source: Literal["mt", "given"]
    """``mt``: the offline model's translation; ``given``: the request's translation."""
    words: list[AlignedWord]


class PairItem(BaseModel):
    text: Annotated[str, StringConstraints(max_length=MT_MAX_TEXT_CHARS)]
    spans: list[tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]] = Field(
        max_length=ALIGN_MAX_SPANS
    )
    """``[start, end)`` character ranges of the sentence's words, in order."""
    joins: list[tuple[Annotated[int, Field(ge=0)], Annotated[int, Field(ge=0)]]] = Field(
        default_factory=list, max_length=ALIGN_MAX_SPANS
    )
    """Pairs of word indices (into ``spans``) that are one unit: a separable verb's particle and
    its verb. They pair with the same English."""
    translation: Annotated[str, StringConstraints(max_length=MT_MAX_TEXT_CHARS)] | None = None
    """An English translation to pair with (from an AI provider). Without it the offline model
    translates the sentence."""


class PairRequest(BaseModel):
    """``POST /translate/pairs``: sentences to translate and pair word by word."""

    source: Literal["nl"]
    target: Literal["en"]
    items: list[PairItem] = Field(max_length=MT_MAX_TEXTS)


class EnglishToken(BaseModel):
    start: int
    end: int
    text: str


class PairedWord(BaseModel):
    start: int
    end: int
    en: list[int]
    """Indices of the English tokens this word pairs with (empty when unpaired)."""
    pair: int | None
    """Index into ``pairs``; the parts of a separable verb share one pair."""
    confidence: float


class WordPair(BaseModel):
    nl: list[int]
    """Indices into the request's ``spans``."""
    en: list[int]
    """Indices into ``english``."""
    confidence: float
    """Mean attention of the English subwords to the Dutch words (0-1)."""


class PairedText(BaseModel):
    text: str
    translation: str
    """English; empty when the translation was rejected (then there are no pairs)."""
    source: Literal["mt", "given"]
    """``mt``: the offline model's translation; ``given``: the request's translation."""
    flags: list[str] = []
    """Checks that flag the English as likely bad; ``rejected`` when it is empty."""
    english: list[EnglishToken]
    words: list[PairedWord]
    pairs: list[WordPair]


# --------------------------------------------------------------------------- practice data

PRACTICE_MAX_LEMMAS = 500
"""Items per ``/forms``, ``/sentences`` and ``/similar`` request (422 above)."""
LemmaStr = Annotated[str, StringConstraints(min_length=1, max_length=100)]


class LemmaPos(BaseModel):
    """A lemma with its spaCy universal POS (``VERB``, ``NOUN``, ``ADJ``, ...)."""

    lemma: LemmaStr
    pos: Annotated[str, StringConstraints(max_length=10)]


class LevelsRequest(BaseModel):
    """``POST /levels``: up to 5000 ``{lemma, pos}`` pairs (spaCy universal POS)."""

    lang: Lang
    lemmas: list[LemmaPos] = Field(max_length=5000)


class FormsRequest(BaseModel):
    """``POST /forms``: up to 500 ``{lemma, pos}`` pairs."""

    lang: Lang
    lemmas: list[LemmaPos] = Field(max_length=PRACTICE_MAX_LEMMAS)


class SeparableForms(BaseModel):
    particle: str
    stem: str


class WordForms(BaseModel):
    """Mirror of the TypeScript ``WordForms`` (``packages/core/src/practice/types.ts``).

    Every field is optional and omitted when unknown (the endpoint uses
    ``response_model_exclude_none``). For separable verbs ``past`` and ``present`` are the
    main-clause forms with the particle ("belde op", "bel op").
    """

    participle: str | None = None
    aux: Literal["hebben", "zijn", "both"] | None = None
    past: tuple[str, str] | None = None
    present: dict[Literal["ik", "jij", "hij", "wij", "jullie", "zij"], str] | None = None
    separable: SeparableForms | None = None
    plural: str | None = None
    diminutive: str | None = None
    inflected: str | None = None
    comparative: str | None = None
    superlative: str | None = None


class SentencesRequest(BaseModel):
    """``POST /sentences``: up to 500 lemmas; ``limit`` 1-10 (default 3), ``maxWords`` 3-40 (15)."""

    lang: Lang
    lemmas: list[LemmaStr] = Field(max_length=PRACTICE_MAX_LEMMAS)
    limit: int = Field(default=3, ge=1, le=10)
    maxWords: int = Field(default=15, ge=3, le=40)  # noqa: N815 (camelCase wire format)


class ExampleSentence(BaseModel):
    """Mirror of the TypeScript ``ExampleSentence``; ``target`` is [start, end) in UTF-16."""

    text: str
    translation: str
    target: tuple[int, int]
    source: Literal["tatoeba"]


class SimilarRequest(BaseModel):
    """``POST /similar``: up to 500 ``{lemma, pos}`` pairs; ``k`` 1-20 (default 8)."""

    lang: Lang
    words: list[LemmaPos] = Field(max_length=PRACTICE_MAX_LEMMAS)
    k: int = Field(default=8, ge=1, le=20)


# ----------------------------------------------------------------------------- grammar

GRAMMAR_EXAMPLE_LIMIT = 400
"""Maximum examples per ``GET /grammar/examples`` request: all a topic keeps in the cache
(:data:`vuurtoren_nlp.grammar_examples.MAX_PER_TOPIC` is this number)."""
GRAMMAR_EXAMPLE_DEFAULT = 40
"""Examples without ``limit``: what the app of 0.4.8 and 0.4.9 expects."""


class GrammarRequest(BaseModel):
    """``POST /grammar``: each text at most :data:`MAX_TEXT_CHARS` characters."""

    lang: Lang
    texts: list[TextStr] = Field(max_length=MAX_ITEMS)


class GrammarHit(BaseModel):
    """One detected grammar construction (see :mod:`vuurtoren_nlp.grammar`)."""

    topic: str
    """Grammar topic id (the file name of the topic page, e.g. ``inversion``)."""
    tokens: list[int]
    """Indices (``Token.i`` of ``/analyze/text`` for the same text) of the construction's words."""
    sent: int
    """Sentence number (``Token.sent``)."""
    sentence: str
    """The sentence text."""
    start: int
    end: int
    """[start, end) of the sentence in the text, UTF-16 code units."""
    note: str
    """One short plain-English line explaining the hit."""


class GrammarExample(BaseModel):
    """A Tatoeba sentence in which a detector fired; ``marks`` are [start, end) UTF-16 spans."""

    text: str
    translation: str
    marks: list[tuple[int, int]]
    note: str
    source: Literal["tatoeba"] = "tatoeba"
