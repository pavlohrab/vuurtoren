"""Offline Dutch -> English machine translation (OPUS-MT ``opus-mt-nl-en`` on CTranslate2).

The model is a data pack (``mt-nl-en``, see :mod:`vuurtoren_nlp.packs`): downloaded or built by
``scripts/fetch_mt_model.py`` into ``$VUURTOREN_DATA_DIR/mt-nl-en/`` (or ``$VUURTOREN_MT_DIR``). It
is loaded lazily on the first request and cached for the process lifetime.
Only ``ctranslate2`` and ``sentencepiece`` are needed (no torch).

:func:`align_texts` also returns the decoder attention, from which :mod:`vuurtoren_nlp.align` reads
the English of single words (their meaning in that sentence). :func:`pair_texts` reads the
word-to-word pairs of whole sentences off the same attention (:mod:`vuurtoren_nlp.pairs`), for the
model's own translation or for a given one (forced decoding).
"""

from __future__ import annotations

import json
import os
import re
import threading
from collections import OrderedDict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from wordfreq import zipf_frequency

from vuurtoren_nlp.align import DISAGREE_FACTOR, AttentionResult, agrees, align_word
from vuurtoren_nlp.datadir import data_path
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.mt_checks import flags_for
from vuurtoren_nlp.pairs import pair_sentence

SUPPORTED_PAIRS = {("nl", "en")}
MODEL_FILES = ("model.bin", "shared_vocabulary.json", "source.spm", "target.spm")
MAX_INPUT_TOKENS = 1024
MAX_OUTPUT_TOKENS = 512
BEAM_SIZE = 4
FETCH_HINT = (
    "The offline translation model (data pack mt-nl-en) is not installed yet. The server "
    "installs it at startup when VUURTOREN_PACKS is on (see GET /health); in development run "
    "`uv run python scripts/fetch_mt_model.py` in server/nlp (about 85 MB)."
)


@dataclass(frozen=True)
class DecodeOptions:
    """How the model searches for its translation (CTranslate2's ``translate_batch`` options)."""

    beam_size: int = BEAM_SIZE
    length_penalty: float = 1.0
    repetition_penalty: float = 1.0
    no_repeat_ngram_size: int = 0


DEFAULT_DECODE = DecodeOptions()


class Translator(Protocol):
    """Anything that translates a batch of sentences (the real engine or a test double)."""

    def translate(self, texts: list[str], options: DecodeOptions = ...) -> list[str]: ...

    def translate_attention(
        self, texts: list[str], options: DecodeOptions = ...
    ) -> list[AttentionResult]: ...

    def encode(self, text: str) -> list[str]: ...

    def translate_pieces(
        self, pieces: list[list[str]], options: DecodeOptions = ...
    ) -> list[AttentionResult]: ...

    def force_attention(self, texts: list[str], targets: list[str]) -> list[AttentionResult]: ...


def model_dir() -> Path:
    """Model location: ``$VUURTOREN_MT_DIR`` or ``server/nlp/data/mt-nl-en``."""
    return data_path("VUURTOREN_MT_DIR", "mt-nl-en")


def _intra_threads(n: int) -> int:
    """``n``, but never more than ``$OMP_THREAD_LIMIT`` allows.

    CTranslate2's intra threads are OpenMP threads. On AMD CPUs it runs its matrix products in
    oneDNN, which gives wrong translations when OpenMP may start fewer threads than asked for
    (``OMP_THREAD_LIMIT=1`` with 4 intra threads broke 29 of 49 sentences of an article).
    """
    env = os.environ.get("OMP_THREAD_LIMIT", "").strip()
    if env.isdigit() and int(env) > 0:
        return min(n, int(env))
    return n


class MtEngine:
    """CTranslate2 + SentencePiece translator for one language pair.

    Thread-safe: a lock serialises batches so concurrent requests do not oversubscribe the CPU
    (CTranslate2 already parallelises one batch over ``intra_threads``).

    Raises:
        FileNotFoundError: from the constructor if model files are missing.
    """

    def __init__(self, path: Path, intra_threads: int | None = None) -> None:
        import ctranslate2
        import sentencepiece

        missing = [f for f in MODEL_FILES if not (path / f).is_file()]
        if missing:
            raise FileNotFoundError(f"missing model files in {path}: {', '.join(missing)}")
        self._src = sentencepiece.SentencePieceProcessor(model_file=str(path / "source.spm"))
        self._tgt = sentencepiece.SentencePieceProcessor(model_file=str(path / "target.spm"))
        # Models converted with the Marian converter add </s> themselves (config.json); the older
        # Transformers conversion did not, so it is appended by hand for those.
        try:
            config = json.loads((path / "config.json").read_text("utf-8"))
        except (OSError, ValueError):
            config = {}
        self._eos = [] if config.get("add_source_eos") else ["</s>"]
        self.intra_threads = _intra_threads(intra_threads or min(4, os.cpu_count() or 1))
        self._model: Any = ctranslate2.Translator(
            str(path),
            device="cpu",
            compute_type="int8",  # the pack is int8 already; older float32 models quantise at load
            inter_threads=1,
            intra_threads=self.intra_threads,
        )
        self._lock = threading.Lock()

    def translate(self, texts: list[str], options: DecodeOptions = DEFAULT_DECODE) -> list[str]:
        """Translate each text; blank texts map to ``""`` without touching the model."""
        return [r.translation for r in self.translate_attention(texts, options)]

    def encode(self, text: str) -> list[str]:
        """The source subwords of ``text`` (stripped), as the model reads them."""
        return self._src.encode(text.strip(), out_type=str)

    def translate_attention(
        self, texts: list[str], options: DecodeOptions = DEFAULT_DECODE
    ) -> list[AttentionResult]:
        """Translate each text and keep the subwords and decoder attention of the best
        hypothesis (the translation is the same as without attention)."""
        return self.translate_pieces([self.encode(t) if t.strip() else [] for t in texts], options)

    def translate_pieces(
        self, pieces: list[list[str]], options: DecodeOptions = DEFAULT_DECODE
    ) -> list[AttentionResult]:
        """:meth:`translate_attention` of sources already split into subwords (by
        :meth:`encode`); an empty source maps to an empty result without touching the model."""
        todo = [i for i, p in enumerate(pieces) if p]
        out = [AttentionResult("", [], [], []) for _ in pieces]
        if not todo:
            return out
        sources = [pieces[i] for i in todo]
        batch = [[*src, *self._eos] for src in sources]
        with self._lock:
            results = self._model.translate_batch(
                batch,
                beam_size=options.beam_size,
                length_penalty=options.length_penalty,
                repetition_penalty=options.repetition_penalty,
                no_repeat_ngram_size=options.no_repeat_ngram_size,
                max_input_length=MAX_INPUT_TOKENS,
                max_decoding_length=MAX_OUTPUT_TOKENS,
                batch_type="tokens",
                max_batch_size=4096,
                return_attention=True,
            )
        for i, src, res in zip(todo, sources, results, strict=True):
            target = res.hypotheses[0]
            attention = res.attention[0] if res.attention else []
            out[i] = AttentionResult(self._tgt.decode(target).strip(), src, target, attention)
        return out

    def force_attention(self, texts: list[str], targets: list[str]) -> list[AttentionResult]:
        """The decoder attention of the given English ``targets`` (forced decoding: the target is
        the decoder's prefix, so the model reads it instead of choosing its own words). The
        translation of each result is its target as given."""
        todo = [
            i
            for i, (s, t) in enumerate(zip(texts, targets, strict=True))
            if s.strip() and t.strip()
        ]
        out = [AttentionResult("", [], [], []) for _ in texts]
        if not todo:
            return out
        sources = [self._src.encode(texts[i].strip(), out_type=str) for i in todo]
        prefixes = [
            self._tgt.encode(targets[i].strip(), out_type=str)[:MAX_OUTPUT_TOKENS] for i in todo
        ]
        with self._lock:
            results = self._model.translate_batch(
                [[*src, *self._eos] for src in sources],
                target_prefix=prefixes,
                beam_size=1,
                max_input_length=MAX_INPUT_TOKENS,
                max_decoding_length=max(len(p) for p in prefixes) + 1,
                return_attention=True,
            )
        for i, src, prefix, res in zip(todo, sources, prefixes, results, strict=True):
            attention = res.attention[0][: len(prefix)] if res.attention else []
            out[i] = AttentionResult(targets[i].strip(), src, prefix, attention)
        return out


_engine: MtEngine | None = None
_engine_lock = threading.Lock()


def get_engine() -> Translator:
    """Return the cached engine, loading it on first use.

    Raises:
        ServiceError: 503 with fetch guidance if the model files are missing.
    """
    global _engine
    if _engine is None:
        with _engine_lock:
            if _engine is None:
                try:
                    _engine = MtEngine(model_dir())
                except FileNotFoundError as e:
                    raise ServiceError(503, f"{FETCH_HINT} ({e})") from e
    return _engine


def translate_texts(source: str, target: str, texts: list[str]) -> list[dict[str, str]]:
    """Translate ``texts`` and return ``[{"text", "translation"}]`` in input order.

    Raises:
        ServiceError: 422 for an unsupported pair, 503 if the model is not installed.
    """
    if (source, target) not in SUPPORTED_PAIRS:
        raise ServiceError(422, f"Unsupported language pair {source}->{target} (only nl->en).")
    translations = [
        clean_output(t) for t in get_engine().translate([clean_source(t) for t in texts])
    ]
    return [
        {"text": t, "translation": tr if plausible(t, tr) else ""}
        for t, tr in zip(texts, translations, strict=True)
    ]


_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")


def plausible(source: str, translation: str) -> bool:
    """False for an output that is not a translation: Dutch again (the model sometimes
    "translates" an odd line into unrelated Dutch), or far longer than its source."""
    if not translation.strip():
        return False
    if len(translation) > 4 * len(source) + 40:
        return False
    sentences = [x.strip().lower() for x in re.split(r"(?<=[.!?])\s+", translation) if x.strip()]
    if len(sentences) > len(set(sentences)):
        return False
    src = {w.lower() for w in _WORD.findall(source)}
    new = [w.lower() for w in _WORD.findall(translation) if w.lower() not in src]
    if len(new) < 3:
        return True
    en = sum(zipf_frequency(w, "en") for w in new) / len(new)
    nl = sum(zipf_frequency(w, "nl") for w in new) / len(new)
    return nl <= en + 0.5


_LEADING_MARKS = re.compile(r"^[\s\-–—•·*]+")
_PAUSE_DASH = re.compile(r"(?<=\s)[–—](?=\s)")
_PADDING = re.compile(r"(?:\s+\.){3,}\s*$")


def clean_source(text: str) -> str:
    """What the model reads, with every character in place (alignment spans stay valid):
    leading dashes and bullets become spaces, and a dash used as a pause (" – ") a comma.
    A line that starts with a dash otherwise makes the model invent a sentence."""
    lead = _LEADING_MARKS.match(text)
    if lead:
        text = " " * lead.end() + text[lead.end() :]
    return _PAUSE_DASH.sub(",", text)


def clean_output(translation: str) -> str:
    """The model's output without the dot padding it sometimes adds (". . . . .")."""
    return _PADDING.sub(".", translation).strip()


_ALIGN_CACHE_SIZE = 256
_align_cache: OrderedDict[tuple[str, str | None], AttentionResult] = OrderedDict()
_align_lock = threading.Lock()


def _cached(
    keys: list[tuple[str, str | None]],
    compute: Callable[[list[tuple[str, str | None]]], list[AttentionResult]],
) -> list[AttentionResult]:
    """Attention results per ``(text, given English or None)``, from a small cache (the reader
    asks for the same sentences often)."""
    with _align_lock:
        found = {k: _align_cache[k] for k in keys if k in _align_cache}
    missing = [k for k in dict.fromkeys(keys) if k not in found]
    if missing:
        found.update(zip(missing, compute(missing), strict=True))
        with _align_lock:
            for k in missing:
                _align_cache[k] = found[k]
            while len(_align_cache) > _ALIGN_CACHE_SIZE:
                _align_cache.popitem(last=False)
    return [found[k] for k in keys]


def _attention(texts: list[str]) -> list[AttentionResult]:
    """The model's own translation of each text, with its attention (cached)."""
    return _cached(
        [(t, None) for t in texts],
        lambda keys: get_engine().translate_attention([t for t, _ in keys]),
    )


def _forced(items: list[tuple[str, str]]) -> list[AttentionResult]:
    """The attention of each given English translation of a text (cached)."""
    return _cached(
        [(t, en) for t, en in items],
        lambda keys: get_engine().force_attention(
            [t for t, _ in keys], [en or "" for _, en in keys]
        ),
    )


def _own_or_forced(
    texts: list[str], given: Sequence[str | None], extra: Sequence[str] = ()
) -> tuple[list[AttentionResult], list[AttentionResult]]:
    """Per text: the attention of its given English (forced decoding) when there is one, else
    of the model's own translation. ``texts`` are cleaned sources. The ``extra`` texts are
    translated by the model in the same batch as the texts without a given English; their
    results come second."""
    own = [i for i, en in enumerate(given) if not (en or "").strip()]
    forced = [i for i, en in enumerate(given) if (en or "").strip()]
    translated = _attention([texts[i] for i in own] + list(extra))
    results: dict[int, AttentionResult] = dict(zip(own, translated, strict=False))
    pairs = [(texts[i], (given[i] or "").strip()) for i in forced]
    results.update(zip(forced, _forced(pairs), strict=True))
    return [results[i] for i in range(len(texts))], translated[len(own) :]


def align_texts(
    source: str,
    target: str,
    items: list[tuple[str, list[tuple[int, int]]]],
    translations: Sequence[str | None] | None = None,
) -> list[dict[str, Any]]:
    """Translate each ``(text, spans)`` and give each character span its English.

    With a given English in ``translations`` (one per item, None for none) the words' English
    comes from the model reading that English (forced decoding) instead of its own translation.

    Returns ``[{"text", "translation", "source", "words": [{"start", "end", "text",
    "confidence"}]}]``; ``source`` is ``"given"`` or ``"mt"``. A word's ``text`` is None when
    its alignment is unclear. The confidence is lowered when the word translated on its own
    disagrees (see :mod:`vuurtoren_nlp.align`).

    Raises:
        ServiceError: 422 for an unsupported pair, 503 if the model is not installed.
    """
    if (source, target) not in SUPPORTED_PAIRS:
        raise ServiceError(422, f"Unsupported language pair {source}->{target} (only nl->en).")
    given = list(translations) if translations is not None else [None] * len(items)
    words = [text[a:b].strip() for text, spans in items for a, b in spans]
    sentences, words_alone = _own_or_forced([clean_source(text) for text, _ in items], given, words)
    alone = iter(r.translation for r in words_alone)
    out: list[dict[str, Any]] = []
    for (text, spans), res, english in zip(items, sentences, given, strict=True):
        found_words = []
        translation = clean_output(res.translation)
        ok = plausible(text, translation)
        for start, end in spans:
            found = align_word(res, clean_source(text), start, end) if res.target and ok else None
            own = next(alone)
            confidence = 0.0
            if found:
                factor = 1.0 if agrees(found.text, own) else DISAGREE_FACTOR
                confidence = round(found.confidence * factor, 3)
            found_words.append(
                {
                    "start": start,
                    "end": end,
                    "text": found.text if found else None,
                    "confidence": confidence,
                }
            )
        out.append(
            {
                "text": text,
                "translation": translation if ok else "",
                "source": "given" if (english or "").strip() else "mt",
                "words": found_words,
            }
        )
    return out


def pair_texts(
    source: str,
    target: str,
    items: list[tuple[str, list[tuple[int, int]], list[tuple[int, int]], str | None]],
) -> list[dict[str, Any]]:
    """Translate each ``(text, spans, joins, given English)`` and pair its words with the
    English words (see :mod:`vuurtoren_nlp.pairs`).

    Without a given English the model translates the sentence itself; with one, the pairs come
    from the model reading that English (forced decoding). A translation that fails
    :func:`plausible` is dropped: no English, no pairs. ``flags`` lists the checks of
    :mod:`vuurtoren_nlp.mt_checks` that fire on the English (``"rejected"`` when dropped).

    Raises:
        ServiceError: 422 for an unsupported pair, 503 if the model is not installed.
    """
    if (source, target) not in SUPPORTED_PAIRS:
        raise ServiceError(422, f"Unsupported language pair {source}->{target} (only nl->en).")
    results, _ = _own_or_forced([clean_source(it[0]) for it in items], [it[3] for it in items])
    out: list[dict[str, Any]] = []
    for (text, spans, joins, english), res in zip(items, results, strict=True):
        translation = clean_output(res.translation)
        ok = bool(res.target) and plausible(text, translation)
        kept = translation if ok else ""
        cleaned = clean_source(text)
        paired = pair_sentence(res, cleaned, kept, spans, joins)
        out.append(
            {
                "text": text,
                "translation": kept,
                "source": "given" if (english or "").strip() else "mt",
                "flags": flags_for(cleaned, res, kept),
                **paired,
            }
        )
    return out


def reset_engine() -> None:
    """Forget the loaded model (after a new ``mt-nl-en`` pack was installed)."""
    global _engine
    with _engine_lock:
        _engine = None
    with _align_lock:
        _align_cache.clear()
