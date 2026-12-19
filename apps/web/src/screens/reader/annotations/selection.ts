/**
 * The learner's selection of words: its two handles, how far they may go, and the text range a
 * highlight saves from it.
 */
import type { AnalyzedToken } from "@app/core";
import { type FlowAnchor, segmentAtChar } from "../flowAnchor.js";

/** A run of words by token index, both ends included. */
export interface Sel {
  first: number;
  last: number;
}

/** The token indices a handle may reach. */
export interface SelBounds {
  min: number;
  max: number;
}

/**
 * The selection with one handle moved to word `token`, kept within `bounds`. A handle dragged past
 * the other becomes the other end, so `first` is never after `last`.
 */
export function extendSel(
  sel: Sel,
  handle: "start" | "end",
  token: number,
  bounds: SelBounds,
): Sel {
  const t = Math.min(Math.max(token, bounds.min), bounds.max);
  const other = handle === "start" ? sel.last : sel.first;
  return { first: Math.min(t, other), last: Math.max(t, other) };
}

/**
 * How far a selection may go: in Book the words on screen, in Scroll the whole text. A Book screen
 * that could not be measured gives the whole text.
 */
export function pageBounds(anchor: FlowAnchor, count: number, mode: "book" | "scroll"): SelBounds {
  const book = mode === "book";
  return {
    min: book && anchor.first !== null ? anchor.first : 0,
    max: book && anchor.last !== null ? anchor.last : count - 1,
  };
}

/**
 * The characters a selection covers (UTF-16 offsets, like Token.start), the hidden page its first
 * word is on, and the text it quotes.
 */
export function selRange(
  sel: Sel,
  tokens: readonly AnalyzedToken[],
  content: string,
  plans: readonly { segment: { charStart: number; charEnd: number } }[],
): { start: number; end: number; segment: number; quote: string } {
  const start = tokens[sel.first]?.start ?? 0;
  const end = tokens[sel.last]?.end ?? start;
  return { start, end, segment: segmentAtChar(plans, start), quote: content.slice(start, end) };
}
