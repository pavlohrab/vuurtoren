/**
 * The Contents tab: the text's headings by level, where the reader is, and the bookmarks in text
 * order under their heading. Book shows the page of each row.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { Fragment } from "react";
import { headingAt, removeBookmarkLabel } from "./places.js";
import { Ribbon } from "./Ribbon.js";

export function ContentsTab({
  outline,
  bookmarks,
  current,
  lang,
  pageOf,
  onJump,
  onRemoveBookmark,
}: {
  outline: readonly OutlineEntry[];
  bookmarks: readonly Annotation[];
  /** The heading the reader is under. */
  current: OutlineEntry | null;
  /** The text's language, for its headings and quotes. */
  lang: string;
  /** Book: the page (from 1) a row goes to. Scroll has none. */
  pageOf?: (char: number) => number | null;
  onJump(char: number): void;
  onRemoveBookmark(a: Annotation): void;
}) {
  if (outline.length === 0 && bookmarks.length === 0)
    return <p className="contents-empty">This text has no headings or bookmarks.</p>;

  // Headings of one level stand at the edge, as a first level, in the normal weight.
  const flat = outline.length > 0 && outline.every((h) => h.level === outline[0]!.level);
  const levelOf = (h: OutlineEntry | null) => (flat ? 1 : (h?.level ?? 1));

  // Each bookmark under the heading it is in; those before the first heading at the top.
  const under = new Map<OutlineEntry | null, Annotation[]>();
  for (const a of [...bookmarks].sort((x, y) => x.start - y.start)) {
    const h = headingAt(outline, a.start);
    under.set(h, [...(under.get(h) ?? []), a]);
  }
  const page = (char: number) => {
    const n = pageOf?.(char);
    return n == null ? null : <span className="contents-page">Page {n}</span>;
  };
  // The removed row goes: the focus moves to the next row, else the one before, else the list.
  const remove = (a: Annotation, from: HTMLElement) => {
    const tab = from.closest(".contents-tab");
    const rows = [
      ...(tab?.querySelectorAll<HTMLElement>(".contents-row, .contents-bm-jump") ?? []),
    ];
    const own = from.parentElement?.querySelector(".contents-bm-jump");
    const k = rows.findIndex((r) => r === own);
    const next = rows[k + 1] ?? rows[k - 1] ?? tab?.closest<HTMLElement>("[role=tabpanel]");
    onRemoveBookmark(a);
    next?.focus({ preventScroll: true });
  };
  const marks = (h: OutlineEntry | null) =>
    under.get(h)?.map((a) => (
      <div key={a.annId} className="contents-bm" data-level={levelOf(h)}>
        <Ribbon
          className="contents-bm-ribbon"
          marked
          plain
          label={removeBookmarkLabel(a.quote)}
          title="Remove the bookmark"
          onToggle={(e) => remove(a, e.currentTarget)}
        />
        <button type="button" className="contents-bm-jump" onClick={() => onJump(a.start)}>
          <span className="contents-bm-text" lang={lang} dir="auto">
            {a.quote}
          </span>
          {page(a.start)}
        </button>
      </div>
    ));

  return (
    <div className="contents-tab" {...(flat ? { "data-flat": "" } : {})}>
      {marks(null)}
      {outline.map((h) => {
        const here = h.char === current?.char;
        return (
          <Fragment key={h.char}>
            <button
              type="button"
              className="contents-row"
              data-level={levelOf(h)}
              {...(here ? { "aria-current": "location" as const } : {})}
              onClick={() => onJump(h.char)}
            >
              <span className="contents-row-text" lang={lang} dir="auto">
                {h.text}
              </span>
              {here ? <span className="contents-here">You are here</span> : page(h.char)}
            </button>
            {marks(h)}
          </Fragment>
        );
      })}
    </div>
  );
}
