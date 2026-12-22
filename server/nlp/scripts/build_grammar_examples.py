"""Precompute the grammar-example cache (optional; ``GET /grammar/examples`` also fills it lazily).

Usage (from server/nlp)::

    uv run python scripts/build_grammar_examples.py            # until full or all are read
    uv run python scripts/build_grammar_examples.py --max 20000

Scans the Tatoeba sentence DB with the grammar detectors and keeps the best examples per topic
in ``data/grammar-examples-nl.sqlite`` (or ``$VUURTOREN_GRAMMAR_CACHE_PATH``; see
``vuurtoren_nlp.grammar_examples``). The Docker image runs this at build time. Resumes where an
earlier run stopped; the cache is rebuilt automatically when the detectors change.
"""

from __future__ import annotations

import argparse
import sys
import time

from vuurtoren_nlp.grammar import TOPICS
from vuurtoren_nlp.grammar_examples import MAX_PER_TOPIC, GrammarExamples
from vuurtoren_nlp.sentences import default_db_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--max", type=int, help="most sentences to scan (default: all)")
    args = parser.parse_args()
    path = default_db_path()
    if not path.is_file():
        print(f"No sentence database at {path}; run scripts/build_sentences.py first.")
        return 1
    scanner = GrammarExamples(path)
    if not scanner.writable():
        print(f"Cannot write the cache at {scanner.cache_db}.")
        return 1
    start = time.monotonic()
    while True:
        # One request per topic with a tiny budget advances the shared scan.
        counts = {t: len(scanner.examples(t, MAX_PER_TOPIC, budget_s=0.5)) for t in sorted(TOPICS)}
        scanned, finished = scanner.progress()
        if (
            all(n >= MAX_PER_TOPIC for n in counts.values())
            or finished
            or (args.max is not None and scanned >= args.max)
        ):
            break
        print(
            f"{time.monotonic() - start:6.0f}s  {scanned} sentences"
            f"  min {min(counts.values())}/{MAX_PER_TOPIC}",
            flush=True,
        )
    # Counted again: the requests after a topic's own can have found more for it.
    for topic in sorted(TOPICS):
        print(f"{topic:22} {len(scanner.examples(topic, MAX_PER_TOPIC, budget_s=0))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
