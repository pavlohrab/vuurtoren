"""Context translation: the model reads a sentence with the sentence before it (``prev``) or
with its whole paragraph (``para``), and the English is cut back into one part per sentence.

The source is the sentences' subwords concatenated, each sentence encoded alone, so sentence
``k`` covers source positions ``[bounds[k], bounds[k + 1])``. The English can be cut only right
after a target piece that ends a sentence (``. ! ? ; :``, possibly followed by closing quotes
or brackets). :func:`cut_back` picks the cuts that give each target piece's attention most to
its own sentence, and accepts them only when, in every segment, the mean attention its pieces
give to its own sentence is at least ``min_mass`` (so a dropped sentence cannot take a part of
its neighbor's English). When the English cannot be cut (a merged or dropped sentence, or
attention that does not follow the sentences), each sentence is translated alone: a sentence
is never left empty or given its neighbor's English.
"""

from __future__ import annotations

from collections.abc import Sequence

from vuurtoren_nlp.align import AttentionResult
from vuurtoren_nlp.translate import DecodeOptions, Translator

MIN_MASS = 0.6
"""Fixed before any result; never tuned on the runs."""
SENTENCE_END = (".", "!", "?", ";", ":")
CLOSING = "\"'”’»)]}"
"""Closing quotes and brackets that may follow a sentence mark (``."``, ``?)``)."""


def _ends_sentence(piece: str) -> bool:
    """True when ``piece`` ends in a sentence mark, possibly followed by closing marks."""
    return piece.rstrip(CLOSING).endswith(SENTENCE_END)


def _decode(pieces: Sequence[str]) -> str:
    """SentencePiece pieces back to text (``▁`` marks a space)."""
    return "".join(pieces).replace("▁", " ").strip()


def cut_back(
    res: AttentionResult, bounds: list[int], min_mass: float = MIN_MASS
) -> list[str] | None:
    """The English of each source sentence, or ``None`` when the translation cannot be cut."""
    n = len(bounds) - 1
    target = list(res.target)
    t_len = len(target)
    if n < 1 or t_len < n:
        return None
    # prefix[k][t]: attention the first t target pieces give to source sentence k
    prefix = [[0.0] * (t_len + 1) for _ in range(n)]
    for t, row in enumerate(res.attention[:t_len]):
        for k in range(n):
            prefix[k][t + 1] = prefix[k][t] + sum(row[bounds[k] : bounds[k + 1]])

    def mass(k: int, a: int, b: int) -> float:
        return prefix[k][b] - prefix[k][a]

    cands = [0, *(c for c in range(1, t_len) if _ends_sentence(target[c - 1])), t_len]
    last = len(cands) - 1
    # best[k][j]: the best mass of sentences 0..k with sentence k ending at cands[j]
    neg = float("-inf")
    best = [[neg] * len(cands) for _ in range(n)]
    back = [[0] * len(cands) for _ in range(n)]
    for j in range(1, len(cands)):
        best[0][j] = mass(0, 0, cands[j])
    for k in range(1, n):
        for j in range(k + 1, len(cands)):
            for i in range(k, j):
                if best[k - 1][i] == neg:
                    continue
                score = best[k - 1][i] + mass(k, cands[i], cands[j])
                if score > best[k][j]:
                    best[k][j], back[k][j] = score, i
    if best[n - 1][last] == neg:
        return None
    ends = [last]
    for k in range(n - 1, 0, -1):
        ends.append(back[k][ends[-1]])
    cuts = [0, *(cands[j] for j in reversed(ends))]
    segments = list(zip(cuts, cuts[1:], strict=False))
    if any(mass(k, a, b) / (b - a) < min_mass for k, (a, b) in enumerate(segments)):
        return None
    english = [_decode(target[a:b]) for a, b in segments]
    return english if all(english) else None


def translate_prevs(
    engine: Translator, pairs: list[tuple[str | None, str]], options: DecodeOptions
) -> list[tuple[str, bool]]:
    """:func:`translate_prev` of many ``(prev, sentence)`` pairs, in one context batch and one
    batch of sentences alone."""
    out: list[tuple[str, bool] | None] = [None] * len(pairs)
    todo = [i for i, (prev, _) in enumerate(pairs) if prev and prev.strip()]
    if todo:
        sources, bounds = [], []
        for i in todo:
            p, s = engine.encode(pairs[i][0] or ""), engine.encode(pairs[i][1])
            sources.append(p + s)
            bounds.append([0, len(p), len(p) + len(s)])
        for i, res, b in zip(todo, engine.translate_pieces(sources, options), bounds, strict=True):
            cut = cut_back(res, b)
            if cut is not None:
                out[i] = (cut[1], True)
    alone = [i for i, r in enumerate(out) if r is None]
    if alone:
        english = engine.translate([pairs[i][1] for i in alone], options)
        for i, en in zip(alone, english, strict=True):
            out[i] = (en, False)
    assert all(r is not None for r in out)
    return out  # type: ignore[return-value]


def translate_prev(
    engine: Translator, prev: str | None, sentence: str, options: DecodeOptions
) -> tuple[str, bool]:
    """The English of ``sentence`` read after ``prev``, and whether the cut-back worked.
    Without ``prev``, or when the cut-back fails, the sentence translated alone."""
    return translate_prevs(engine, [(prev, sentence)], options)[0]


def translate_paragraphs(
    engine: Translator,
    paragraphs: list[list[str]],
    options: DecodeOptions,
    wanted: list[list[int]] | None = None,
) -> list[tuple[list[str], list[bool]]]:
    """:func:`translate_paragraph` of many paragraphs, in one context batch and one batch of
    sentences alone. ``wanted[k]`` lists the sentences of paragraph ``k`` whose English is
    needed (default: all); the result for that paragraph holds their English in that order,
    and when it cannot be cut only those sentences are translated alone."""
    if wanted is None:
        wanted = [list(range(len(p))) for p in paragraphs]
    out: list[tuple[list[str], list[bool]] | None] = [None] * len(paragraphs)
    sources, bounds = [], []
    for sentences in paragraphs:
        encoded = [engine.encode(s) for s in sentences]
        b = [0]
        for e in encoded:
            b.append(b[-1] + len(e))
        sources.append([p for e in encoded for p in e])
        bounds.append(b)
    if paragraphs:
        results = engine.translate_pieces(sources, options)
        for k, (res, b) in enumerate(zip(results, bounds, strict=True)):
            cut = cut_back(res, b)
            if cut is not None:
                out[k] = ([cut[i] for i in wanted[k]], [True] * len(wanted[k]))
    alone = [k for k, r in enumerate(out) if r is None]
    flat = [paragraphs[k][i] for k in alone for i in wanted[k]]
    english = iter(engine.translate(flat, options) if flat else [])
    for k in alone:
        out[k] = ([next(english) for _ in wanted[k]], [False] * len(wanted[k]))
    assert all(r is not None for r in out)
    return out  # type: ignore[return-value]


def translate_paragraph(
    engine: Translator, sentences: list[str], options: DecodeOptions
) -> tuple[list[str], list[bool]]:
    """The English of each sentence of a paragraph read whole, and whether the cut-back worked
    for it. When the cut-back fails, every sentence translated alone."""
    return translate_paragraphs(engine, [sentences], options)[0]
