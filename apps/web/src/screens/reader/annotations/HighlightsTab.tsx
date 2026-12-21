/**
 * The Highlights tab: the text's highlights and their notes in text order under their headings.
 * A row jumps to its highlight where the text has it now. Those the text no longer holds go last,
 * under one group that says so, and have no jump (as in the Markdown export).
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
  // Each highlight where the text has it now, in text order, under its heading; those not found
  // last, in the order they were saved in the text.
  const groups = useMemo(() => {
    const all = highlights
      .filter((a) => a.kind === "highlight")
      .map((a) => ({ a, at: locateAnnotation(content, a)?.start ?? null }));
    const placed = all
      .flatMap((r) => (r.at === null ? [] : [{ a: r.a, at: r.at }]))
      .sort((x, y) => x.at - y.at);
    const lost = all.filter((r) => r.at === null).sort((x, y) => x.a.start - y.a.start);
    const out: { heading: OutlineEntry | null; rows: { a: Annotation; at: number | null }[] }[] =
      [];
    for (const row of placed) {
      const heading = headingAt(outline, row.at);
      const last = out.at(-1);
      if (last && last.heading === heading) last.rows.push(row);
      else out.push({ heading, rows: [row] });
    }
    return {
      out,
      lost,
      total: all.length,
      notes: all.filter((r) => r.a.note).length,
    };
  }, [highlights, content, outline]);

  const row = ({ a, at }: { a: Annotation; at: number | null }) => {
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
      </div>
    ) : (
      <button
        key={a.annId}
        type="button"
        className="hl-item"
        // A screen reader hears the quote and the note apart; the screen shows nothing new.
        {...(a.note
          ? {
              "aria-label": `${a.quote}${/[.!?…]["”’»)]*$/.test(a.quote) ? "" : "."} Note: ${a.note}`,
            }
          : {})}
        onClick={() => onJump(at)}
      >
        {inner}
      </button>
    );
  };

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
          {rows.map(row)}
        </section>
      ))}
      {groups.lost.length > 0 ? (
        <section className="hl-section">
          <h3 className="hl-group">not found in the text</h3>
          {groups.lost.map(row)}
        </section>
      ) : null}
    </div>
  );
}
