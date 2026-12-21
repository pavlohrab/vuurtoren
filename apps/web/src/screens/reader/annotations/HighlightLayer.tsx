/**
 * The learner's highlights on the page: one box per line in the highlight's color, under the
 * words. The layer is the text's first child (`.reader-turn`), so it moves with Book's screens
 * and Scroll's scrolling, and a page turn's copy of the page carries it. The boxes are the
 * selection's line boxes (lineBoxes), from the words alone: never a word's English (Gloss), a
 * blank's answer (Cloze) or Side by side's English. A highlight with a note ends in a note mark,
 * a button after its last character (its full stop, if one follows) that opens the note.
 */
import type { AnalyzedToken } from "@app/core";
import { locateAnnotation } from "@app/core";
import type { Annotation, HighlightColor } from "@app/db";
import { StickyNote } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { WORD_OR_BLANK } from "../flowAnchor.js";
import { lineBoxes, pageAt } from "./SelectionLayer.js";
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
  /** A tap on a highlight's note mark. */
  onNote?: (h: PlacedHighlight) => void;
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
    const pageOf = pageAt(root.closest<HTMLElement>(".book") ?? root);
    const origin = layer.getBoundingClientRect();
    const boxes: { c: string; left: number; top: number; width: number; height: number }[] = [];
    /** Where each note mark goes (by annId): after its highlight's last character. */
    const ends = new Map<string, { left: number; top: number }>();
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
      if (h.note && end)
        ends.set(h.note, {
          left: (closingEnd(b, end) ?? end.right) - origin.left,
          top: end.top - origin.top,
        });
    }
    for (const m of notes?.children ?? []) {
      const btn = m as HTMLElement;
      const at = ends.get(btn.dataset["ann"] ?? "");
      btn.hidden = !at;
      // The 24 x 32 target: the 12 px mark sits 6 px in, raised to the line's top.
      if (at) Object.assign(btn.style, { left: `${at.left - 3}px`, top: `${at.top - 9}px` });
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
    const notes = notesRef.current;
    const mo = new MutationObserver((list) => {
      if (list.some((m) => !layer.contains(m.target) && !notes?.contains(m.target))) soon();
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    ro?.observe(root);
    const fonts = (document as { fonts?: FontFaceSet }).fonts;
    fonts?.addEventListener?.("loadingdone", soon);
    window.addEventListener("resize", soon);
    return () => {
      window.cancelAnimationFrame(frame);
      mo.disconnect();
      ro?.disconnect();
      fonts?.removeEventListener?.("loadingdone", soon);
      window.removeEventListener("resize", soon);
    };
  }, []);

  const withNote = props.highlights.filter((h) => h.a.note);
  return (
    <>
      <div ref={layerRef} className="hl-layer" aria-hidden />
      <div ref={notesRef} className="hl-notes">
        {withNote.map((h) => (
          <button
            key={h.a.annId}
            type="button"
            className="note-mark"
            data-ann={h.a.annId}
            aria-label="Open the note"
            title="Open the note"
            hidden
            onClick={() => props.onNote?.(h)}
          >
            <StickyNote aria-hidden />
          </button>
        ))}
      </div>
    </>
  );
}
