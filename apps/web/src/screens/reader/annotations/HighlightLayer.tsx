/**
 * The learner's highlights on the page: one box per line in the highlight's color, under the
 * words. The layer is the text's first child (`.reader-turn`), so it moves with Book's screens
 * and Scroll's scrolling, and a page turn's copy of the page carries it. The boxes are the
 * selection's line boxes (lineBoxes), from the words alone: never a word's English (Gloss), a
 * blank's answer (Cloze) or Side by side's English. A highlight with a note has a note mark, a
 * button right after its last character (after its full stop, if one follows) that opens the note.
 * Like a footnote mark it is small and raised: it sits in the gap between the line above's
 * descenders and this line's tallest letters, so it covers no letter, and the text's lines stay
 * where they were. While a search is on, its matches have a faint tint and the one jumped to a
 * strong mark, drawn last and with no note mark. Neither is saved.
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
    const span = at ? wordSpan(tokens, at.start, at.end) : null;
    if (span) out.push({ a, ...span });
  }
  return out.sort((x, y) => x.a.createdAt - y.a.createdAt);
}

/**
 * The first and last word token that `start`..`end` (UTF-16 offsets in the text) touches, or null
 * when it touches no word.
 */
export function wordSpan(
  tokens: readonly AnalyzedToken[],
  start: number,
  end: number,
): { first: number; last: number } | null {
  let first: number | null = null;
  let last: number | null = null;
  // The tokens are in text order: the first that ends after the start, found by halving.
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.end <= start) lo = mid + 1;
    else hi = mid;
  }
  for (let k = lo; k < tokens.length && tokens[k]!.start < end; k++) {
    const t = tokens[k]!;
    if (!t.is_word) continue;
    first ??= t.i;
    last = t.i;
  }
  return first !== null && last !== null ? { first, last } : null;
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

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A note mark's target is this wide, around its icon. */
const TARGET_W = 24;
/** Between a highlight's last character and its mark's icon, and between two icons, in px. */
const AFTER = 1;
const APART = 3;

/** Where a note mark is wanted: right of `x`, in the band from `top` to `bottom`, up to `limit`. */
export interface NoteWant {
  id: string;
  /** The right edge of the highlight's last character (its full stop, if one follows). */
  x: number;
  /** The band above the line's ink: from the line above's descenders to this line's ascenders. */
  top: number;
  bottom: number;
  /** The furthest right the mark may reach: the screen, the text area, the other column or page. */
  limit: number;
}

/** A note mark's target (its top-left and size, on the screen) and its icon inside it. */
export interface NoteSpot {
  left: number;
  top: number;
  width: number;
  height: number;
  icon: { x: number; y: number; size: number };
}

/**
 * Where each note mark goes. Its icon is as large as the band allows, 8 to 12 px, right after
 * its highlight. Its target is the band's height (never over a letter) and 24 px wide. A ribbon
 * beside the line keeps the mark left of it. Two marks on one line keep their icons apart, and
 * where their targets would meet they split the space between their icons.
 */
export function placeNoteMarks(
  wants: readonly NoteWant[],
  ribbons: readonly Box[],
): Map<string, NoteSpot> {
  const out = new Map<string, NoteSpot>();
  const lines: NoteWant[][] = [];
  for (const w of [...wants].sort((p, q) => p.top - q.top || p.x - q.x)) {
    const line = lines.find((l) => Math.abs(l[0]!.top - w.top) < 1);
    if (line) line.push(w);
    else lines.push([w]);
  }
  for (const line of lines) {
    line.sort((p, q) => p.x - q.x);
    const { top, bottom } = line[0]!;
    const height = bottom - top;
    const size = Math.max(8, Math.min(12, Math.floor(height) - 2));
    const pad = (TARGET_W - size) / 2;
    const limits = line.map((w) =>
      ribbons
        .filter((r) => r.top < bottom && top < r.bottom && r.right > w.x)
        .reduce((m, r) => Math.min(m, r.left), w.limit),
    );
    // Right after the words, clear of the icon before; then back inside the limits.
    const lefts = line.map((w) => w.x + AFTER);
    for (let k = 1; k < lefts.length; k++)
      lefts[k] = Math.max(lefts[k]!, lefts[k - 1]! + size + APART);
    for (let k = lefts.length - 1; k >= 0; k--) {
      lefts[k] = Math.min(lefts[k]!, limits[k]! - size - pad);
      if (k < lefts.length - 1) lefts[k] = Math.min(lefts[k]!, lefts[k + 1]! - size - APART);
    }
    const spans = lefts.map((l) => ({ left: l - pad, right: l + size + pad }));
    for (let k = 1; k < spans.length; k++)
      if (spans[k - 1]!.right > spans[k]!.left) {
        const mid = (lefts[k - 1]! + size + lefts[k]!) / 2;
        spans[k - 1]!.right = mid;
        spans[k]!.left = mid;
      }
    line.forEach((w, k) =>
      out.set(w.id, {
        left: spans[k]!.left,
        top,
        width: spans[k]!.right - spans[k]!.left,
        height,
        icon: { x: lefts[k]! - spans[k]!.left, y: (height - size) / 2, size },
      }),
    );
  }
  return out;
}

/** Punctuation that closes a sentence or a quote: the note mark goes after it. */
const CLOSING = /^[.,:;!?…”’»)\]]+/;

/**
 * The right edge of the punctuation right after word `b` on its last line (`line`), or null when
 * none follows there.
 */
function closingEnd(b: HTMLElement, line: { top: number; bottom: number }): number | null {
  const next = b.nextSibling;
  if (!next) return null;
  const m = CLOSING.exec(next.textContent ?? "");
  if (!m) return null;
  let r: DOMRect | undefined;
  if (next.nodeType === Node.TEXT_NODE) {
    const piece = document.createRange();
    piece.setStart(next, 0);
    piece.setEnd(next, m[0].length);
    if (typeof piece.getClientRects !== "function") return null;
    const rects = piece.getClientRects();
    r = rects[rects.length - 1];
  } else if (next instanceof HTMLElement) {
    r = next.getBoundingClientRect();
  }
  if (!r || r.width === 0) return null;
  const mid = (r.top + r.bottom) / 2;
  return mid >= line.top && mid <= line.bottom ? r.right : null;
}

/** A font's heights, in px: its box above and under the baseline, its tallest letters, its tails. */
interface Ink {
  ascent: number;
  descent: number;
  tall: number;
  tail: number;
}
const inks = new Map<string, Ink | null>();
let pen: OffscreenCanvasRenderingContext2D | null | undefined;

/** The heights of the font `font` (a CSS font), measured once; null where nothing measures. */
function inkOf(font: string): Ink | null {
  if (inks.has(font)) return inks.get(font)!;
  let ink: Ink | null = null;
  pen ??= typeof OffscreenCanvas === "function" ? new OffscreenCanvas(1, 1).getContext("2d") : null;
  if (pen) {
    pen.font = font;
    const box = pen.measureText("Hg");
    const tall = pen.measureText("bdfhkltéëBDHKLT");
    const tail = pen.measureText("gjpqy");
    if (box.fontBoundingBoxAscent > 0)
      ink = {
        ascent: box.fontBoundingBoxAscent,
        descent: box.fontBoundingBoxDescent,
        tall: tall.actualBoundingBoxAscent,
        tail: tail.actualBoundingBoxDescent,
      };
  }
  inks.set(font, ink);
  return ink;
}

/**
 * The band above the ink of the line whose text box is `line`, set in word `b`'s font: from the
 * line above's tails to this line's tallest letters. Without a measured font (jsdom), the
 * reading font's proportions.
 */
function bandAbove(b: HTMLElement, line: { top: number; bottom: number }): Box {
  const cs = getComputedStyle(b);
  const box = line.bottom - line.top;
  const size = parseFloat(cs.fontSize) || box / 1.49;
  const ink = inkOf(`${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`) ?? {
    ascent: box * 0.79,
    descent: box * 0.21,
    tall: size * 0.77,
    tail: size * 0.26,
  };
  const leading = parseFloat(cs.lineHeight) || box * 1.14;
  const baseline = line.top + ink.ascent;
  return {
    left: 0,
    right: 0,
    top: baseline - leading + ink.tail,
    bottom: baseline - ink.tall,
  };
}

/**
 * How far right a note mark at word `b` may reach: the screen; in Book, half way to the next
 * page's text (the spine, on a spread); in Side by side, the English column; else the text area.
 */
function limitAt(
  b: HTMLElement,
  root: HTMLElement,
  edges: ((p: number) => { left: number; right: number }) | null,
  page: number,
): number {
  let limit = Math.min(window.innerWidth, document.documentElement.clientWidth || Infinity);
  if (edges) {
    const [here, next] = [edges(page), edges(page + 1)];
    const book = root.closest<HTMLElement>(".book")!.getBoundingClientRect();
    return Math.min(limit, book.right, (here.right + next.left) / 2 - 2);
  }
  const flow = root.closest<HTMLElement>(".scroll-flow")?.getBoundingClientRect();
  if (flow) limit = Math.min(limit, flow.right);
  const nl = b.closest(".k-sbs-nl");
  const en = nl?.parentElement?.querySelector(".k-sbs-en")?.getBoundingClientRect();
  if (nl && en && en.width > 0 && en.left >= nl.getBoundingClientRect().right - 1)
    limit = Math.min(limit, en.left - 4);
  return limit;
}

/**
 * A search tint or mark in runs: the words under a highlight or a Translate pair apart (`onHl`),
 * so there it draws only its line and the highlight keeps its color and the text its contrast.
 */
function apart(
  span: { first: number; last: number },
  colored: readonly { first: number; last: number }[],
  c: "found" | "match",
): { c: "found" | "match"; first: number; last: number; onHl?: boolean }[] {
  const out: { c: "found" | "match"; first: number; last: number; onHl?: boolean }[] = [];
  for (let i = span.first; i <= span.last; i++) {
    const onHl = colored.some((h) => i >= h.first && i <= h.last);
    const run = out.at(-1);
    if (run && !!run.onHl === onHl) run.last = i;
    else out.push({ c, first: i, last: i, ...(onHl ? { onHl } : {}) });
  }
  return out;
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
  /** The highlight whose bar is open (its id): it has an edge. */
  held?: string | null;
  /** Translate's colored pairs: drawn over the highlights, never saved. */
  pairs?: readonly PairMark[];
  /** The search's other matches: their words, faintly tinted, never saved. */
  found?: readonly { first: number; last: number }[];
  /** The search match jumped to: its words, marked over the rest, never saved. */
  match?: { first: number; last: number } | null;
  /** Changes when the text is laid out again (text size, view, Book's layout and screen). */
  layoutKey: string;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  /** The words given data-found by the last draw. */
  const foundRef = useRef<HTMLElement[]>([]);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const draw = () => {
    const layer = layerRef.current;
    const root = layer?.parentElement;
    if (!layer || !root) return;
    const match = latest.current.match;
    const colored: { first: number; last: number }[] = [
      ...latest.current.highlights,
      ...(latest.current.pairs ?? []).flatMap(runsOf),
    ];
    const marks: {
      c: HighlightColor | "found" | "match";
      first: number;
      last: number;
      note?: string;
      onHl?: boolean;
      held?: boolean;
    }[] = [
      ...latest.current.highlights.map((h) => ({
        c: h.a.color ?? "yellow",
        first: h.first,
        last: h.last,
        ...(h.a.note ? { note: h.a.annId } : {}),
        held: h.a.annId === latest.current.held,
      })),
      ...(latest.current.pairs ?? []).flatMap(runsOf),
      ...(latest.current.found ?? []).flatMap((f) => apart(f, colored, "found")),
      ...(match ? apart(match, colored, "match") : []),
    ];
    // The search's words: data-found, so a to-learn fill gives way to the tint (reader.css). Set
    // here on the words, not through the text's render, so a search draws no word again.
    const searched = new Set<HTMLElement>();
    for (const f of [...(latest.current.found ?? []), ...(match ? [match] : [])])
      for (let i = f.first; i <= f.last; i++) {
        const w = wordOrBlankEl(root, i);
        if (w) searched.add(w);
      }
    for (const w of foundRef.current) if (!searched.has(w)) w.removeAttribute("data-found");
    for (const w of searched) w.setAttribute("data-found", "");
    foundRef.current = [...searched];
    const notes = notesRef.current;
    // Nothing to draw: nothing measured (the boxes that were there go).
    if (!marks.length && !layer.children.length && !notes?.children.length) return;
    // Scroll's bookmark ribbons, in the margin a mark at a line's end may reach.
    const ribbons = [
      ...(root.parentElement?.querySelectorAll<HTMLElement>(".margin-marks > .margin-mark") ?? []),
    ]
      .filter((r) => r.style.visibility !== "hidden")
      .map((r) => r.getBoundingClientRect());
    const book = root.closest<HTMLElement>(".book");
    const pageOf = pageAt(book ?? root);
    const edges = book ? pageEdges(book) : null;
    const origin = layer.getBoundingClientRect();
    const boxes: {
      c: string;
      onHl?: boolean;
      held?: boolean;
      left: number;
      top: number;
      width: number;
      height: number;
    }[] = [];
    /** The marks to place, on the screen: right after their highlight, above its last line. */
    const wants: NoteWant[] = [];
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
            ...(h.onHl ? { onHl: true } : {}),
            ...(h.held ? { held: true } : {}),
            left: l.left - origin.left,
            top: l.top - origin.top,
            width: l.right - l.left,
            height: l.bottom - l.top,
          });
        }
      if (h.note && end) {
        const band = bandAbove(b, end);
        wants.push({
          id: h.note,
          x: closingEnd(b, end) ?? end.right,
          top: band.top,
          bottom: band.bottom,
          limit: limitAt(b, root, edges, pageOf(end.right - 1)),
        });
      }
    }
    const ends = placeNoteMarks(wants, ribbons);
    // The marks: their icons first in the text (a page turn's copy keeps them), their buttons
    // last (NoteMarks), so they come after the text in the focus order.
    const buttons = root.querySelector(":scope > .hl-notes--marks");
    for (const m of [...(notes?.children ?? []), ...(buttons?.children ?? [])]) {
      const el = m as HTMLElement;
      const at = ends.get(el.dataset["ann"] ?? "");
      el.hidden = !at;
      if (!at) continue;
      Object.assign(el.style, {
        left: `${at.left - origin.left}px`,
        top: `${at.top - origin.top}px`,
        width: `${at.width}px`,
        height: `${at.height}px`,
      });
      const icon = el.querySelector<SVGElement>("svg");
      if (icon)
        Object.assign(icon.style, {
          left: `${at.icon.x}px`,
          top: `${at.icon.y}px`,
          width: `${at.icon.size}px`,
          height: `${at.icon.size}px`,
          // The same line on any size: 1.5 at 12 px.
          strokeWidth: `${18 / at.icon.size}`,
        });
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
      box.toggleAttribute("data-on-hl", !!b.onHl);
      box.toggleAttribute("data-held", !!b.held);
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
  }, [props.highlights, props.held, props.pairs, props.found, props.match, props.layoutKey]);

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
