/**
 * The Highlights tab: the text's highlights and their notes in text order under their headings.
 * A row jumps to its highlight where the text has it now; one the text no longer holds stays under
 * the heading it was saved under, says so and has no jump.
 */
import { locateAnnotation, type OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { Pencil } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { headingAt } from "./places.js";

const plural = (n: number) => `${n} highlight${n === 1 ? "" : "s"}`;

/** "You have 3 highlights, and 2 of them have a note." */
function countLine(total: number, notes: number): string {
  const have = `You have ${plural(total)}`;
  if (notes === 0) return `${have}.`;
  if (notes === total)
    return total === 1 ? `${have}, and it has a note.` : `${have}, and all of them have a note.`;
  return `${have}, and ${notes} of them ${notes === 1 ? "has" : "have"} a note.`;
}

export function HighlightsTab({
  outline,
  highlights,
  content,
  lang,
  onJump,
  footer,
}: {
  outline: readonly OutlineEntry[];
  highlights: readonly Annotation[];
  /** The text, to find each highlight where it is now. */
  content: string;
  /** The text's language, for its headings and quotes. */
  lang: string;
  onJump(char: number): void;
  /** Sits next to the count (Export). */
  footer?: ReactNode;
}) {
  // Each highlight where the text has it now (null: not found), in text order, under its heading.
  const groups = useMemo(() => {
    const placed = highlights
      .filter((a) => a.kind === "highlight")
      .map((a) => ({ a, at: locateAnnotation(content, a)?.start ?? null }))
      .sort((x, y) => (x.at ?? x.a.start) - (y.at ?? y.a.start));
    const out: { heading: OutlineEntry | null; rows: typeof placed }[] = [];
    for (const row of placed) {
      const heading = headingAt(outline, row.at ?? row.a.start);
      const last = out.at(-1);
      if (last && last.heading === heading) last.rows.push(row);
      else out.push({ heading, rows: [row] });
    }
    return { out, total: placed.length, notes: placed.filter((p) => p.a.note).length };
  }, [highlights, content, outline]);

  const tools =
    groups.total > 0 || footer ? (
      <div className="hl-tools">
        {groups.total > 0 ? (
          <span className="hl-count">{countLine(groups.total, groups.notes)}</span>
        ) : (
          <span className="hl-count-space" />
        )}
        {footer}
      </div>
    ) : null;

  return (
    <div className="hl-tab">
      {tools}
      {groups.total === 0 ? (
        <p className="contents-empty">Press and hold a word to highlight it or to add a note.</p>
      ) : null}
      {groups.out.map(({ heading, rows }) => (
        <section key={`${heading?.char ?? "top"}-${rows[0]!.a.annId}`} className="hl-section">
          {heading ? (
            <h3 className="hl-group" lang={lang}>
              {heading.text}
            </h3>
          ) : null}
          {rows.map(({ a, at }) => {
            const inner = (
              <>
                <span className="hl-quote" lang={lang}>
                  <mark data-c={a.color ?? "yellow"}>{a.quote}</mark>
                </span>
                {a.note ? (
                  <span className="hl-note">
                    <Pencil size={14} aria-hidden />
                    <span>{a.note}</span>
                  </span>
                ) : null}
              </>
            );
            return at === null ? (
              <div key={a.annId} className="hl-item" data-lost="">
                {inner}
                <span className="hl-lost">not found in the text</span>
              </div>
            ) : (
              <button key={a.annId} type="button" className="hl-item" onClick={() => onJump(at)}>
                {inner}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}
