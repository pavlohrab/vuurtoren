/**
 * A text's highlights in the order the Highlights tab and the Markdown export both use: where the
 * text has each one now, in text order, under its heading; those the text no longer holds last.
 */
import { locateAnnotation, type OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { headingAt } from "./places.js";

/** The group heading of the highlights the text no longer holds (tab and export). */
export const LOST_GROUP = "These words are no longer in the text.";

export interface HighlightRow {
  a: Annotation;
  /** Where the text has it now, or null when it no longer holds the quote. */
  at: number | null;
}

export interface HighlightGroups {
  /** Runs of placed highlights under one heading (null: before the first heading). */
  placed: { heading: OutlineEntry | null; rows: HighlightRow[] }[];
  /** Highlights the text no longer holds, in the order they were saved in the text. */
  lost: HighlightRow[];
  /** All highlights (bookmarks are not counted). */
  total: number;
  /** Highlights with a note. */
  notes: number;
}

export function highlightGroups(
  outline: readonly OutlineEntry[],
  highlights: readonly Annotation[],
  content: string,
): HighlightGroups {
  const all = highlights
    .filter((a) => a.kind === "highlight")
    .map((a) => ({ a, at: locateAnnotation(content, a)?.start ?? null }));
  const rows = all
    .flatMap((r) => (r.at === null ? [] : [{ a: r.a, at: r.at }]))
    .sort((x, y) => x.at - y.at);
  const lost = all.filter((r) => r.at === null).sort((x, y) => x.a.start - y.a.start);
  const placed: HighlightGroups["placed"] = [];
  for (const row of rows) {
    const heading = headingAt(outline, row.at);
    const last = placed.at(-1);
    if (last && last.heading === heading) last.rows.push(row);
    else placed.push({ heading, rows: [row] });
  }
  return { placed, lost, total: all.length, notes: all.filter((r) => r.a.note).length };
}
