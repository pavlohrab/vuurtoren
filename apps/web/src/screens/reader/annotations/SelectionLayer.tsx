/**
 * The selection on the page: its tint, one box per line from its first character to its last on
 * that line (spaces and punctuation included), and the two handles that move its ends. Both sit
 * in a box the size of the text area, so nothing of the selection covers the bars when the text
 * scrolls it away. A tap anywhere else closes it, and that tap does nothing more (no page turn,
 * no word card).
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { WORD, wordEnd, wordStart } from "../flowAnchor.js";
import { followLayout } from "./followLayout.js";
import { extendSel, type Sel, type SelBounds } from "./selection.js";
import { swallowClickAfter, wordAt } from "./useHoldSelect.js";
import { wordEl } from "./wordIndex.js";

/** Half the handle's 44 px hit area: its bar stands on the word's edge. */
const HALF = 22;

/** Text that is not the Dutch text: the English under a word, a hint, Side by side's English. */
const NOT_TEXT = ".k-gloss-mark, .k-gloss-note, .k-cloze-hint, .k-sbs-en, .book-leaves";

/** A box on the screen. */
export interface LineBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The boxes of the text's pieces joined into one box per line: a piece belongs to the line its
 * middle is on, in its own page (`pageOf` its middle x: the two pages of a spread share their line
 * heights, and no box crosses the spine). Lines come out in the order they first appear.
 */
export function lineBoxes(
  rects: Iterable<DOMRect>,
  pageOf: (x: number) => number = () => 0,
): LineBox[] {
  const lines: (LineBox & { page: number })[] = [];
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    const mid = (r.top + r.bottom) / 2;
    const page = pageOf((r.left + r.right) / 2);
    const line = lines.find((l) => l.page === page && mid >= l.top && mid <= l.bottom);
    if (!line) {
      lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, page });
      continue;
    }
    line.left = Math.min(line.left, r.left);
    line.right = Math.max(line.right, r.right);
    line.top = Math.min(line.top, r.top);
    line.bottom = Math.max(line.bottom, r.bottom);
  }
  return lines.map(({ left, right, top, bottom }) => ({ left, right, top, bottom }));
}

/**
 * Book's page at screen x, from the column and gap BookPages sets on its stage, counted from the
 * text's left edge; Scroll has one.
 */
export function pageAt(area: HTMLElement): (x: number) => number {
  const vp = area.querySelector(".book-vp");
  const px = (k: string) => parseFloat(area.style.getPropertyValue(k));
  const col = px("--book-col");
  const gap = px("--book-gap") || 0;
  if (!vp || !(col > 0)) return () => 0;
  const left = vp.getBoundingClientRect().left;
  return (x) => Math.floor((x - left + gap / 2) / (col + gap));
}

/** Book's page `p` (as pageAt counts) from its left edge to its right, on the screen; Scroll: null. */
export function pageEdges(
  area: HTMLElement,
): ((p: number) => { left: number; right: number }) | null {
  const vp = area.querySelector(".book-vp");
  const px = (k: string) => parseFloat(area.style.getPropertyValue(k));
  const col = px("--book-col");
  const gap = px("--book-gap") || 0;
  if (!vp || !(col > 0)) return null;
  const left = vp.getBoundingClientRect().left;
  return (p) => ({ left: left + p * (col + gap), right: left + p * (col + gap) + col });
}

/** The boxes of the text from word `a` to word `b`, both included, piece by piece. */
function textRects(a: HTMLElement, b: HTMLElement): DOMRect[] {
  const rects: DOMRect[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  walker.currentNode = a;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const inB = b.contains(n);
    if (!inB && b.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) break;
    const el = n.parentElement;
    if (!el || el.closest(NOT_TEXT)) continue;
    const piece = document.createRange();
    piece.selectNodeContents(n);
    if (typeof piece.getClientRects === "function") rects.push(...piece.getClientRects());
    else {
      // jsdom measures no text: the word's own box.
      const w = el.closest<HTMLElement>(WORD);
      if (w) rects.push(w.getBoundingClientRect());
    }
  }
  return rects;
}

export function SelectionLayer(props: {
  /** The text (`.reader-turn`). */
  root: HTMLElement;
  sel: Sel;
  bounds: SelBounds;
  onChange: (sel: Sel) => void;
  /** A handle is being dragged (the bar waits), or no longer. */
  onDrag: (dragging: boolean) => void;
  onClose: () => void;
  /** The text area (Book's stage, Scroll's scroller): nothing of the selection shows outside it. */
  area: () => HTMLElement | null;
  /** The selection left the text area (scrolled away), or came back. */
  onAway: (away: boolean) => void;
  /** The reading theme's custom properties: the tint and the handles sit on the text. */
  style?: CSSProperties;
  /** Translate's colors are on the words: the tint and the handles give way to them. */
  quiet?: boolean;
}) {
  const { root, sel } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const clipRef = useRef<HTMLDivElement>(null);
  const boxesRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // The words of the selection carry data-sel (looked up by index: no scan of the text).
  useLayoutEffect(() => {
    const marked: HTMLElement[] = [];
    for (let i = sel.first; i <= sel.last; i++) {
      const w = wordEl(root, i);
      if (!w) continue;
      w.setAttribute("data-sel", "");
      marked.push(w);
    }
    return () => marked.forEach((w) => w.removeAttribute("data-sel"));
  }, [root, sel.first, sel.last]);

  // The tint and the handles follow the text when it scrolls, lifts or reflows under them, placed
  // in the text area's box; nothing runs while nothing moves.
  const follow = useRef<ReturnType<typeof followLayout> | null>(null);
  useLayoutEffect(() => {
    let away: boolean | null = null;
    const place = () => {
      const clip = clipRef.current;
      const boxes = boxesRef.current;
      const areaEl = latest.current.area();
      const area = areaEl?.getBoundingClientRect();
      const a = wordEl(root, latest.current.sel.first);
      const b = wordEl(root, latest.current.sel.last);
      if (!clip || !boxes || !area || !a || !b) return "";
      Object.assign(clip.style, {
        left: `${area.left}px`,
        top: `${area.top}px`,
        width: `${area.width}px`,
        height: `${area.height}px`,
      });
      const lines = lineBoxes(textRects(a, b), pageAt(areaEl!));
      while (boxes.children.length > lines.length) boxes.lastElementChild!.remove();
      while (boxes.children.length < lines.length) {
        const box = document.createElement("div");
        box.className = "sel-box";
        boxes.appendChild(box);
      }
      lines.forEach((l, k) => {
        Object.assign((boxes.children[k] as HTMLElement).style, {
          left: `${l.left - area.left}px`,
          top: `${l.top - area.top}px`,
          width: `${l.right - l.left}px`,
          height: `${l.bottom - l.top}px`,
        });
      });
      const ends = [wordStart(a), wordEnd(b)] as const;
      for (const [h, r] of [
        [startRef.current, ends[0]],
        [endRef.current, ends[1]],
      ] as const) {
        if (!h) continue;
        const x = h === startRef.current ? r.left : r.right;
        h.style.left = `${x - area.left - HALF}px`;
        h.style.top = `${r.top - area.top}px`;
        h.style.height = `${r.height}px`;
      }
      const now = !lines.some((l) => l.bottom > area.top && l.top < area.bottom);
      if (now !== away) {
        away = now;
        latest.current.onAway(now);
      }
      return [
        area.left,
        area.top,
        area.width,
        area.height,
        ...lines.flatMap((l) => [l.left, l.top, l.right, l.bottom]),
        ends[0].left,
        ends[0].top,
        ends[1].right,
        ends[1].top,
      ].join(",");
    };
    const areaEl = latest.current.area();
    const f = followLayout(areaEl ? [root, areaEl] : [root], place);
    follow.current = f;
    return () => {
      f.stop();
      follow.current = null;
    };
  }, [root]);
  // A new selection (a hold, a handle's drag): placed at once.
  useLayoutEffect(() => {
    follow.current?.now();
  }, [sel.first, sel.last]);

  // A handle's drag is its own: the book never sees its pointerdown, so it never swipes.
  useEffect(() => {
    const el = root;
    const handles = [startRef.current, endRef.current];
    if (handles.some((h) => !h)) return;
    let drag: { id: number; fixed: number; dy: number } | null = null;
    const offs: Array<() => void> = [];
    for (const h of handles as HTMLDivElement[]) {
      const which = h.dataset["selHandle"] as "start" | "end";
      const down = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        h.setPointerCapture?.(e.pointerId);
        const s = latest.current.sel;
        // The finger holds the knob, off the line: aim at the line the handle stands on.
        const off = e.pointerType === "touch" ? HALF : 8;
        drag = {
          id: e.pointerId,
          fixed: which === "start" ? s.last : s.first,
          dy: which === "start" ? off : -off,
        };
        latest.current.onDrag(true);
      };
      const move = (e: PointerEvent) => {
        if (!drag || e.pointerId !== drag.id) return;
        e.stopPropagation();
        const i = wordAt(el, e.clientX, e.clientY + drag.dy);
        if (i === null) return;
        const next = extendSel(
          { first: drag.fixed, last: drag.fixed },
          "end",
          i,
          latest.current.bounds,
        );
        const s = latest.current.sel;
        if (next.first !== s.first || next.last !== s.last) latest.current.onChange(next);
      };
      const up = (e: PointerEvent) => {
        if (!drag || e.pointerId !== drag.id) return;
        e.stopPropagation();
        drag = null;
        latest.current.onDrag(false);
      };
      h.addEventListener("pointerdown", down);
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
      h.addEventListener("pointercancel", up);
      offs.push(() => {
        h.removeEventListener("pointerdown", down);
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        h.removeEventListener("pointercancel", up);
      });
    }
    return () => {
      offs.forEach((off) => off());
      if (drag) latest.current.onDrag(false);
    };
  }, [root]);

  // A tap anywhere but the handles and the bar closes the selection. On the text it goes no
  // further (no page turn, no bars, no word card); a button elsewhere still works. A scroll, a
  // swipe or a new hold is not a tap: the selection stays (a page turn takes it away).
  useEffect(() => {
    let tap: { id: number; x: number; y: number; t: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-sel-handle], .sel-bar")) return;
      if (t && (root.contains(t) || t.closest(".book, .scroll-flow")))
        swallowClickAfter(e.pointerId);
      tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    };
    const onMove = (e: PointerEvent) => {
      if (tap && e.pointerId === tap.id && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) >= 10)
        tap = null;
    };
    const onUp = (e: PointerEvent) => {
      if (!tap || e.pointerId !== tap.id) return;
      const held = e.timeStamp - tap.t >= LONG_PRESS_MS;
      tap = null;
      if (!held) latest.current.onClose();
    };
    const onCancel = (e: PointerEvent) => {
      if (tap && e.pointerId === tap.id) tap = null;
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
    };
  }, [root]);

  return createPortal(
    <div
      ref={clipRef}
      className={props.quiet ? "sel-clip sel-clip--quiet" : "sel-clip"}
      style={props.style}
      aria-hidden
    >
      <div ref={boxesRef} />
      <div ref={startRef} className="sel-handle" data-sel-handle="start" />
      <div ref={endRef} className="sel-handle" data-sel-handle="end" />
    </div>,
    document.body,
  );
}
