"""A seeded sample of detector hits from the Tatoeba sentence DB, for judging precision by hand.

Usage (from server/nlp)::

    uv run python scripts/sample_detector_hits.py --topics numbers,adverbs \\
        --skip 20000 --seed 1219 --n 30 --exclude judged-1.txt judged-2.txt

Scans the sentences in the order of the server's example scan (5 to 14 words, ``ORDER BY (id *
2654435761) % 4294967296, id``), skips the first ``--skip``, drops the sentences whose text is in
an ``--exclude`` file (a sample printed earlier; case and spaces do not count), and runs every
``detect_*`` function of ``vuurtoren_nlp.grammar``. Prints, per topic, the number of sentences with
a hit and ``--n`` of them drawn with ``random.Random(seed)``, the marked words in brackets.
"""

from __future__ import annotations

import argparse
import random
import re
import sqlite3
import sys
from collections.abc import Iterable
from pathlib import Path

from vuurtoren_nlp import grammar
from vuurtoren_nlp.grammar_examples import MAX_WORDS, MIN_WORDS
from vuurtoren_nlp.models import TextAnalysis
from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.sentences import default_db_path

BATCH = 256
_SAMPLE_LINE = re.compile(r"^\s*\d+\.\s+(.*?)(?:\s+\|.*)?$")


def normalize(text: str) -> str:
    return " ".join(text.split()).lower()


def excluded_texts(paths: Iterable[Path]) -> set[str]:
    """The sentences of earlier samples (``12. Ik heb [drie] katten.   | …``), normalized."""
    out: set[str] = set()
    for path in paths:
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            m = _SAMPLE_LINE.match(line)
            if m:
                out.add(normalize(m.group(1).replace("[", "").replace("]", "")))
    return out


def bracket(text: str, analysis: TextAnalysis, hits: list[tuple[int, ...]]) -> str:
    """``text`` with the tokens of ``hits`` in brackets; neighbouring marked tokens share one."""
    raw = text.encode("utf-16-le")
    marked = {i for h in hits for i in h}
    out, pos = [], 0
    for t in analysis.tokens:
        if t.i not in marked:
            continue
        start = t.start if t.i - 1 not in marked else None
        end = t.end if t.i + 1 not in marked else None
        if start is not None:
            out.append(raw[2 * pos : 2 * start].decode("utf-16-le") + "[")
            pos = start
        if end is not None:
            out.append(raw[2 * pos : 2 * end].decode("utf-16-le") + "]")
            pos = end
    out.append(raw[2 * pos :].decode("utf-16-le"))
    return "".join(out)


def detectors() -> list[grammar.Detector]:
    skip = {"detect_sentence", "detect_grammar"}
    return [
        f for name, f in vars(grammar).items() if name.startswith("detect_") and name not in skip
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--topics", required=True, help="comma-separated topic ids")
    parser.add_argument("--skip", type=int, default=20_000)
    parser.add_argument("--seed", type=int, default=1219)
    parser.add_argument("--n", type=int, default=30)
    parser.add_argument("--exclude", type=Path, nargs="*", default=[])
    parser.add_argument("--db", type=Path, default=None, help="sentence DB (default: the bundled)")
    args = parser.parse_args()
    topics = args.topics.split(",")
    path = args.db or default_db_path()
    if not path.is_file():
        print(f"No sentence database at {path}.", file=sys.stderr)
        return 1
    skip_texts = excluded_texts(args.exclude)
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    rows = con.execute(
        "SELECT id, text FROM sentences WHERE n_words BETWEEN ? AND ?"
        " ORDER BY (id * 2654435761) % 4294967296, id LIMIT -1 OFFSET ?",
        (MIN_WORDS, MAX_WORDS, args.skip),
    ).fetchall()
    kept = [r for r in rows if normalize(r[1]) not in skip_texts]
    dropped, rows = len(rows) - len(kept), kept
    found: dict[str, list[str]] = {t: [] for t in topics}
    funcs = detectors()
    for k in range(0, len(rows), BATCH):
        batch = rows[k : k + BATCH]
        for (_, text), analysis in zip(
            batch, analyze_texts("nl", [r[1] for r in batch]), strict=True
        ):
            by_topic: dict[str, list[tuple[int, ...]]] = {}
            for s in grammar.split_sentences(analysis):
                for f in funcs:
                    for h in f(s):
                        if h.topic in found:
                            by_topic.setdefault(h.topic, []).append(h.tokens)
            for topic, hits in by_topic.items():
                found[topic].append(bracket(text, analysis, hits))
        print(f"{k + len(batch)} of {len(rows)}", file=sys.stderr, flush=True)
    print(f"sentences scanned: {len(rows)} (skipped {args.skip}, excluded {dropped})")
    for topic in topics:
        hits = found[topic]
        print(f"\n### {topic}: hits {len(hits)}")
        sample = random.Random(args.seed).sample(hits, min(args.n, len(hits)))
        for k, line in enumerate(sample, 1):
            print(f"{k:2}. {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
