/**
 * Finding a highlight or bookmark again after the text changed. Offsets are UTF-16 code units
 * (String.slice), like Token.start.
 */
import { paragraphStarts } from "./outline.js";

/** The candidate nearest to `at`; the earlier one on a tie. */
function nearest(candidates: number[], at: number): number | null {
  let best: number | null = null;
  for (const c of candidates) {
    if (best === null || Math.abs(c - at) < Math.abs(best - at)) best = c;
  }
  return best;
}

/**
 * Where an annotation is in `content` now: its own range while that still holds the quote, else
 * the occurrence of the quote nearest to its old start, else null. A bookmark goes to the
 * paragraph start nearest to its old start whose paragraph begins with the quote.
 */
export function locateAnnotation(
  content: string,
  a: { kind: "highlight" | "bookmark"; start: number; end: number; quote: string },
): { start: number; end: number } | null {
  if (a.kind === "bookmark") {
    const at = nearest(
      paragraphStarts(content).filter((p) => content.startsWith(a.quote, p)),
      a.start,
    );
    return at === null ? null : { start: at, end: at };
  }
  if (content.slice(a.start, a.end) === a.quote) return { start: a.start, end: a.end };
  if (!a.quote) return null;
  const hits: number[] = [];
  for (let i = content.indexOf(a.quote); i >= 0; i = content.indexOf(a.quote, i + 1)) hits.push(i);
  const at = nearest(hits, a.start);
  return at === null ? null : { start: at, end: at + a.quote.length };
}
