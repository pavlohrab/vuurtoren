/**
 * The selection on the page: the tint on its words and the two handles that move its ends. A tap
 * anywhere else closes it, and that tap does nothing more (no page turn, no word card).
 */
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { WORD, wordEnd, wordStart } from "../flowAnchor.js";
import { extendSel, type Sel, type SelBounds } from "./selection.js";
import { swallowClickAfter, wordAt } from "./useHoldSelect.js";

/** Half the handle's 44 px hit area: its bar stands on the word's edge. */
const HALF = 22;

/** The live word with token index `i` (never a page turn's copy). */
export function wordEl(root: HTMLElement, i: number): HTMLElement | null {
  for (const w of root.querySelectorAll<HTMLElement>(`${WORD}[data-i="${i}"]`))
    if (!w.closest(".book-leaves")) return w;
  return null;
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
  /** The reading theme's custom properties: the handles stand on the text. */
  style?: CSSProperties;
}) {
  const { root, sel } = props;
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const startRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // The tint: on the words themselves, so it moves with them (a scroll, a lift).
  useLayoutEffect(() => {
    const el = root;
    const marked: HTMLElement[] = [];
    for (const w of el.querySelectorAll<HTMLElement>(WORD)) {
      const i = Number(w.dataset["i"]);
      if (i < sel.first || i > sel.last) continue;
      w.setAttribute("data-sel", "");
      marked.push(w);
    }
    return () => marked.forEach((w) => w.removeAttribute("data-sel"));
  }, [root, sel.first, sel.last]);

  // The handles stand on the first word's first line and the last word's last line, followed
  // each frame while the selection is open (the text scrolls, lifts and reflows under them).
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      const el = root;
      const a = el && wordEl(el, latest.current.sel.first);
      const b = el && wordEl(el, latest.current.sel.last);
      for (const [h, r] of [
        [startRef.current, a ? wordStart(a) : null],
        [endRef.current, b ? wordEnd(b) : null],
      ] as const) {
        if (!h) continue;
        if (!r) {
          h.style.display = "none";
          continue;
        }
        const x = h === startRef.current ? r.left : r.right;
        h.style.display = "";
        h.style.left = `${x - HALF}px`;
        h.style.top = `${r.top}px`;
        h.style.height = `${r.height}px`;
      }
      frame = window.requestAnimationFrame(place);
    };
    place();
    return () => window.cancelAnimationFrame(frame);
  }, [root]);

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
  // further (no page turn, no bars, no word card); a button elsewhere still works.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-sel-handle], .sel-bar")) return;
      if (t && (root.contains(t) || t.closest(".book, .scroll-flow")))
        swallowClickAfter(e.pointerId);
      latest.current.onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [root]);

  return createPortal(
    <>
      <div
        ref={startRef}
        className="sel-handle"
        data-sel-handle="start"
        style={props.style}
        aria-hidden
      />
      <div
        ref={endRef}
        className="sel-handle"
        data-sel-handle="end"
        style={props.style}
        aria-hidden
      />
    </>,
    document.body,
  );
}
