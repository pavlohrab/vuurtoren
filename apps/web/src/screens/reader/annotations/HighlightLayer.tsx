/**
 * The learner's highlights on the page: one box per line in the highlight's color, under the
 * words. The layer is the text's first child (`.reader-turn`), so it moves with Book's screens
 * and Scroll's scrolling, and a page turn's copy of the page carries it. The boxes are the
 * selection's line boxes (lineBoxes), from the words alone: never a word's English (Gloss), a
 * blank's answer (Cloze) or Side by side's English. A highlight with a note has a note mark, a
 * button in the margin right of its last line (the page's margin in Book), that opens the note:
 * never over a word, and the text's lines stay where they were.
 */
import type { AnalyzedToken } from "@app/core";
import { locateAnnotation } from "@app/core";
import type { Annotation, HighlightColor } from "@app/db";
import { StickyNote } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { WORD_OR_BLANK } from "../flowAnchor.js";
import { noteMarkLabel } from "./places.js";
import { lineBoxes, pageAt, pageEdges } from "./SelectionLayer.js";
import type { PairMark } from "./TranslatePop.js";
import { wordOrBlankEl } from "./wordIndex.js";

/** A highlight where it is in the text now: its first and last token. */
export interface PlacedHighlight {
  a: Annotation;
  first: number;
  last: number;
}

/**
 * The highlights `locateAnnotation` finds in `content`, by token, oldest first (a newer one draws
 * over an older one). A highlight it cannot place is left out.
 */
export function placeHighlights(
  highlights: readonly Annotation[],
  content: string,
  tokens: readonly AnalyzedToken[],
): PlacedHighlight[] {
  const out: PlacedHighlight[] = [];
  for (const a of highlights) {
    if (a.kind !== "highlight") continue;
    const at = locateAnnotation(content, a);
    if (!at) continue;
    let first: number | null = null;
    let last: number | null = null;
    // The tokens are in text order: the first that ends after the start, found by halving.
    let lo = 0;
    let hi = tokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tokens[mid]!.end <= at.start) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < tokens.length && tokens[k]!.start < at.end; k++) {
      const t = tokens[k]!;
      if (!t.is_word) continue;
      first ??= t.i;
      last = t.i;
    }
    if (first !== null && last !== null) out.push({ a, first, last });
  }
  return out.sort((x, y) => x.a.createdAt - y.a.createdAt);
}

/** The tokens in any highlight. */
export function highlightedTokens(placed: readonly PlacedHighlight[]): ReadonlySet<number> {
  const s = new Set<number>();
  for (const p of placed) for (let i = p.first; i <= p.last; i++) s.add(i);
  return s;
}

/** The highlight on top at token `i` (the newest), or null. */
export function highlightAt(placed: readonly PlacedHighlight[], i: number): PlacedHighlight | null {
  for (let k = placed.length - 1; k >= 0; k--) {
    const p = placed[k]!;
    if (i >= p.first && i <= p.last) return p;
  }
  return null;
}

/** Where the words are: the Reader's paragraphs and Side by side's Dutch. */
const TEXT = ".k-reader, .k-sbs-nl";
/** Not the words: a word's English, a blank's hint and its button, Side by side's English. */
const NOT_WORDS =
  ".k-gloss-mark, .k-gloss-note, .k-cloze-hint, .k-cloze-hintbtn, .k-sbs-en, .k-gmark, button:not(.k-tok)";

/**
 * The boxes of the words from `a` to `b` (both included) and the spaces between them, in runs: a
 * piece that is not the words (a word's English) ends a run, so no box covers it.
 */
function wordRuns(root: HTMLElement, a: HTMLElement, b: HTMLElement): DOMRect[][] {
  const runs: DOMRect[][] = [[]];
  const run = () => runs[runs.length - 1]!;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  walker.currentNode = a;
  for (let n: Node | null = a; n; n = walker.nextNode()) {
    if (
      n !== b &&
      !b.contains(n) &&
      b.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING
    )
      break;
    if (n instanceof HTMLInputElement) {
      // An open blank: its own box, never its value.
      if (n.matches(".k-cloze")) run().push(n.getBoundingClientRect());
      continue;
    }
    if (n.nodeType !== Node.TEXT_NODE) continue;
    const el = n.parentElement;
    if (!el) continue;
    if (el.closest(NOT_WORDS)) {
      if (run().length > 0) runs.push([]);
      continue;
    }
    if (!el.closest(TEXT)) continue;
    const piece = document.createRange();
    piece.selectNodeContents(n);
    if (typeof piece.getClientRects === "function") run().push(...piece.getClientRects());
    else {
      // jsdom measures no text: the word's own box.
      const w = el.closest<HTMLElement>(WORD_OR_BLANK);
      if (w) run().push(w.getBoundingClientRect());
    }
  }
  return runs;
}

/** A note mark's target, in px: 24 wide, 32 high, the 12 px mark 6 px in and 10 px down. */
const MARK = { w: 24, h: 32, icon: 12, x: 6, y: 10 };

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
const meets = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Where a note mark goes (`at`, its target's top-left, on the screen) so that no bookmark ribbon
 * in Scroll's margin covers it: right of a ribbon's button (a computer's ribbon removes the
 * bookmark, so a click on the note never lands on it), or under a phone's ribbon (`still`, it
 * takes no taps), so the two never merge.
 */
export function clearOfRibbons(
  at: { left: number; top: number },
  ribbons: readonly (Box & { still: boolean })[],
): { left: number; top: number } {
  let { left, top } = at;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const r of ribbons) {
      const target = { left, right: left + MARK.w, top, bottom: top + MARK.h };
      const icon = {
        left: left + MARK.x - 1,
        right: left + MARK.x + MARK.icon + 1,
        top: top + MARK.y - 1,
        bottom: top + MARK.y + MARK.icon + 1,
      };
      if (!r.still && meets(target, r)) {
        left = r.right;
        moved = true;
      } else if (r.still && meets(icon, r)) {
        top = r.bottom + 2 - MARK.y;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { left, top };
}

/**
 * Where each note mark goes, on the screen. `wants` are in reading order: each starts right of its
 * line (`left`, `top`: its target's top-left) and its icon may reach as far right as `limit` (the
 * screen's edge, or the next page). A mark keeps clear of the ribbons (clearOfRibbons) and of the
 * marks placed before it: beside them while the margin has room, else stacked above or under them
 * in the margin, so every mark stays on the screen and no two targets overlap.
 */
export function placeNoteMarks(
  wants: readonly { id: string; left: number; top: number; limit: number }[],
  ribbons: readonly (Box & { still: boolean })[],
): Map<string, { left: number; top: number }> {
  const out = new Map<string, { left: number; top: number }>();
  const placed: Box[] = [];
  const targetAt = (left: number, top: number) => ({
    left,
    right: left + MARK.w,
    top,
    bottom: top + MARK.h,
  });
  const free = (left: number, top: number) => {
    const t = targetAt(left, top);
    const icon = {
      left: left + MARK.x - 1,
      right: left + MARK.x + MARK.icon + 1,
      top: top + MARK.y - 1,
      bottom: top + MARK.y + MARK.icon + 1,
    };
    return placed.every((p) => !meets(t, p)) && ribbons.every((r) => !meets(r.still ? icon : t, r));
  };
  for (const w of wants) {
    const base = clearOfRibbons({ left: w.left, top: w.top }, ribbons);
    let at: { left: number; top: number } | null = null;
    for (const dy of [0, MARK.h, -MARK.h, 2 * MARK.h, -2 * MARK.h, 3 * MARK.h, -3 * MARK.h]) {
      for (let j = 0; !at; j++) {
        const left = base.left + j * MARK.w;
        if (j > 0 && left + MARK.x + MARK.icon > w.limit) break;
        if (free(left, base.top + dy)) at = { left, top: base.top + dy };
      }
      if (at) break;
    }
    at ??= base;
    placed.push(targetAt(at.left, at.top));
    out.set(w.id, at);
  }
  return out;
}

/**
 * The right edge of the text column at word `b`: Book's page it is on, Side by side's Dutch
 * column, or the Reader's column.
 */
function columnRight(
  b: HTMLElement,
  root: HTMLElement,
  edges: ((p: number) => { left: number; right: number }) | null,
  page: number,
): number {
  if (edges) return edges(page).right;
  const col = b.closest(".k-sbs-nl") ?? root.querySelector(".k-reader") ?? root;
  return col.getBoundingClientRect().right;
}

/** A pair's Dutch words in runs of neighbors, so the box stops at a word between them. */
function runsOf(m: PairMark): { c: HighlightColor; first: number; last: number }[] {
  const out: { c: HighlightColor; first: number; last: number }[] = [];
  for (const i of [...m.tokens].sort((x, y) => x - y)) {
    const run = out[out.length - 1];
    if (run && i === run.last + 1) run.last = i;
    else out.push({ c: m.c, first: i, last: i });
  }
  return out;
}

export function HighlightLayer(props: {
  highlights: readonly PlacedHighlight[];
  /** Translate's colored pairs: drawn over the highlights, never saved. */
  pairs?: readonly PairMark[];
  /** Changes when the text is laid out again (text size, view, Book's layout and screen). */
  layoutKey: string;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const draw = () => {
    const layer = layerRef.current;
    const root = layer?.parentElement;
    if (!layer || !root) return;
    const marks: { c: HighlightColor; first: number; last: number; note?: string }[] = [
      ...latest.current.highlights.map((h) => ({
        c: h.a.color ?? "yellow",
        first: h.first,
        last: h.last,
        ...(h.a.note ? { note: h.a.annId } : {}),
      })),
      ...(latest.current.pairs ?? []).flatMap(runsOf),
    ];
    const notes = notesRef.current;
    // Nothing to draw: nothing measured (the boxes that were there go).
    if (!marks.length && !layer.children.length && !notes?.children.length) return;
    // Scroll's bookmark ribbons, in the same margin.
    const ribbons = [
      ...(root.parentElement?.querySelectorAll<HTMLElement>(".margin-marks > .margin-mark") ?? []),
    ]
      .filter((r) => r.style.visibility !== "hidden")
      .map((r) => {
        const b = r.getBoundingClientRect();
        return {
          left: b.left,
          right: b.right,
          top: b.top,
          bottom: b.bottom,
          still: r.classList.contains("margin-mark--still"),
        };
      });
    const book = root.closest<HTMLElement>(".book");
    const pageOf = pageAt(book ?? root);
    const edges = book ? pageEdges(book) : null;
    const origin = layer.getBoundingClientRect();
    const boxes: { c: string; left: number; top: number; width: number; height: number }[] = [];
    /** Where each note mark goes (by annId): in the margin, on its highlight's last line. */
    const ends = new Map<string, { left: number; top: number }>();
    /** The marks to place, on the screen: right of their line, as far right as `limit`. */
    const wants: { id: string; left: number; top: number; limit: number }[] = [];
    const bookRight = book?.getBoundingClientRect().right ?? Infinity;
    const flowRight =
      root.closest<HTMLElement>(".scroll-flow")?.getBoundingClientRect().right ?? Infinity;
    for (const h of marks) {
      let a: HTMLElement | null = null;
      let b: HTMLElement | null = null;
      for (let i = h.first; i <= h.last && !a; i++) a = wordOrBlankEl(root, i);
      for (let i = h.last; i >= h.first && !b; i--) b = wordOrBlankEl(root, i);
      if (!a || !b) continue;
      let end: { left: number; right: number; top: number; bottom: number } | null = null;
      for (const r of wordRuns(root, a, b))
        for (const l of lineBoxes(r, pageOf)) {
          end = l;
          boxes.push({
            c: h.c,
            left: l.left - origin.left,
            top: l.top - origin.top,
            width: l.right - l.left,
            height: l.bottom - l.top,
          });
        }
      if (h.note && end) {
        const page = pageOf(end.right - 1);
        const right = columnRight(b, root, edges, page);
        // Never past the screen, the text area, or into the next page's words.
        const limit = Math.min(
          window.innerWidth,
          edges ? Math.min(bookRight, edges(page + 1).left - 2) : flowRight,
        );
        wants.push({
          id: h.note,
          left: right + 2,
          top: Math.round(end.top + (end.bottom - end.top - MARK.h) / 2),
          limit,
        });
      }
    }
    // In reading order: line by line, then along the line.
    const lastOf = new Map(marks.map((m) => [m.note, m.last]));
    wants.sort((x, y) => x.top - y.top || lastOf.get(x.id)! - lastOf.get(y.id)!);
    for (const [id, at] of placeNoteMarks(wants, ribbons))
      ends.set(id, {
        left: Math.round(at.left - origin.left),
        top: Math.round(at.top - origin.top),
      });
    // The marks: their icons first in the text (a page turn's copy keeps them), their buttons
    // last (NoteMarks), so they come after the text in the focus order.
    const buttons = root.querySelector(":scope > .hl-notes--marks");
    for (const m of [...(notes?.children ?? []), ...(buttons?.children ?? [])]) {
      const el = m as HTMLElement;
      const at = ends.get(el.dataset["ann"] ?? "");
      el.hidden = !at;
      if (at) Object.assign(el.style, { left: `${at.left}px`, top: `${at.top}px` });
    }
    while (layer.children.length > boxes.length) layer.lastElementChild!.remove();
    while (layer.children.length < boxes.length) {
      const box = document.createElement("div");
      box.className = "hl-box";
      layer.appendChild(box);
    }
    boxes.forEach((b, k) => {
      const box = layer.children[k] as HTMLElement;
      box.dataset["c"] = b.c;
      Object.assign(box.style, {
        left: `${b.left}px`,
        top: `${b.top}px`,
        width: `${b.width}px`,
        height: `${b.height}px`,
      });
    });
  };
  const drawRef = useRef(draw);
  useLayoutEffect(() => {
    drawRef.current = draw;
  });

  useLayoutEffect(() => {
    drawRef.current();
  }, [props.highlights, props.pairs, props.layoutKey]);

  // The text changes under the boxes on its own too: a resize, a font that loads, the English
  // that arrives in Gloss, a blank answered. Drawn again on the next frame.
  useEffect(() => {
    const layer = layerRef.current;
    const root = layer?.parentElement;
    if (!layer || !root) return;
    let frame = 0;
    const soon = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        drawRef.current();
      });
    };
    const ours = (n: Node) =>
      layer.contains(n) || (n instanceof Element && !!n.closest(".hl-notes"));
    const mo = new MutationObserver((list) => {
      if (list.some((m) => !ours(m.target))) soon();
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    // Scroll's bookmark ribbons are placed after the text: the note marks keep clear of them.
    const lift = root.parentElement;
    const ribbons = new MutationObserver((list) => {
      if (list.some((m) => m.target instanceof Element && m.target.closest(".margin-marks")))
        soon();
    });
    if (lift)
      ribbons.observe(lift, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style"],
      });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    ro?.observe(root);
    const fonts = (document as { fonts?: FontFaceSet }).fonts;
    fonts?.addEventListener?.("loadingdone", soon);
    window.addEventListener("resize", soon);
    return () => {
      window.cancelAnimationFrame(frame);
      mo.disconnect();
      ribbons.disconnect();
      ro?.disconnect();
      fonts?.removeEventListener?.("loadingdone", soon);
      window.removeEventListener("resize", soon);
    };
  }, []);

  const withNote = props.highlights.filter((h) => h.a.note);
  return (
    <>
      <div ref={layerRef} className="hl-layer" aria-hidden />
      {/* The marks' icons, for a page turn's copy (the live page shows NoteMarks' buttons). */}
      <div ref={notesRef} className="hl-notes hl-notes--icons" aria-hidden>
        {withNote.map((h) => (
          <span key={h.a.annId} className="note-mark" data-ann={h.a.annId} hidden>
            <StickyNote />
          </span>
        ))}
      </div>
    </>
  );
}

/**
 * The note marks' buttons, the text's last child: after the text in the focus order, in reading
 * order, each named from its highlight. HighlightLayer places them.
 */
export function NoteMarks(props: {
  highlights: readonly PlacedHighlight[];
  onNote: (h: PlacedHighlight) => void;
}) {
  const withNote = props.highlights
    .filter((h) => h.a.note)
    .sort((x, y) => x.last - y.last || x.first - y.first);
  return (
    <div className="hl-notes hl-notes--marks">
      {withNote.map((h) => (
        <button
          key={h.a.annId}
          type="button"
          className="note-mark"
          data-ann={h.a.annId}
          aria-label={noteMarkLabel(h.a.quote)}
          title="Open the note"
          hidden
          onClick={() => props.onNote(h)}
        >
          <StickyNote aria-hidden />
        </button>
      ))}
    </div>
  );
}
