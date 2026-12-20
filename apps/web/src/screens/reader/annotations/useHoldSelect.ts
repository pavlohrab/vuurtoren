/**
 * Press and hold a word to select it. A finger (or pen) holds still for LONG_PRESS_MS; a mouse
 * drags over the words, or holds too. In Book the hold sits on top of the page turn: once it
 * fires, the book gets its own pointercancel, and the rest of that gesture (its moves, its
 * release, the click after it) reaches nothing but the selection.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { WORD, wordEnd, wordStart } from "../flowAnchor.js";
import { extendSel, type Sel, type SelBounds } from "./selection.js";

/** A finger that moves this far before the hold fires is swiping or scrolling (as BookPages). */
const MOVE_PX = 10;
/** How long after the release the click it makes is still taken (as BookPages after a swipe). */
const CLICK_MS = 400;

/** The token index of the word at a point in `root`, or null when no word is near. */
export function wordAt(root: HTMLElement, x: number, y: number): number | null {
  // What the browser hit first: a word, or a handle or gap over it.
  const hit = document.elementsFromPoint?.(x, y) ?? [];
  for (const el of hit) {
    const w = el.closest<HTMLElement>(WORD);
    if (w && root.contains(w)) return Number(w.dataset["i"]);
  }
  // Between words (a space, the end of a line): the nearest word on that line.
  let best: number | null = null;
  let bestD = Infinity;
  for (const w of root.querySelectorAll<HTMLElement>(WORD)) {
    if (w.closest(".book-leaves")) continue;
    for (const r of [wordStart(w), wordEnd(w)]) {
      if (r.width === 0 && r.height === 0) continue;
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      // Off the line counts for much more than along it.
      const d = dy * 1000 + dx;
      if (d < bestD) {
        bestD = d;
        best = Number(w.dataset["i"]);
      }
    }
  }
  return bestD <= 40 * 1000 ? best : null;
}

/** Where the gesture's click is never taken: the bars, the handles, a popover. */
const NOT_TAKEN = ".sel-bar, [data-sel-handle], .k-popover";

/** A click on the text area (Book's stage, Scroll's scroller), which a gesture's click is. */
function onText(t: EventTarget | null): boolean {
  if (!(t instanceof Element) || t.closest(NOT_TAKEN)) return false;
  return t.closest(".book, .scroll-flow, .reader-turn") !== null;
}

/**
 * The click that ends pointer `id`'s gesture goes nowhere: no page turn, no bars, no word card.
 * Nor do the mouse events a phone sends after a touch, so the focus stays where it is (on the
 * selection bar). Only a click on the text is taken, never one on a bar or a handle; and only
 * until the next press or CLICK_MS after the release, so a gesture that makes no click (a finger
 * that moved) never takes a later tap.
 */
export function swallowClickAfter(id: number): void {
  let timer = 0;
  let released = false;
  const types = ["mousedown", "mouseup", "click"] as const;
  const done = () => {
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onUp, true);
    window.removeEventListener("pointerdown", onNext, true);
    for (const t of types) window.removeEventListener(t, onMouse, true);
    window.clearTimeout(timer);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    released = true;
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onUp, true);
    window.clearTimeout(timer);
    timer = window.setTimeout(done, CLICK_MS);
  };
  // The gesture's own click always comes before the next press: once that press comes, the click
  // never will.
  const onNext = () => {
    if (released) done();
  };
  const onMouse = (e: MouseEvent) => {
    // A mouse presses before its pointerup: that press is its own, not one to take.
    if (e.type !== "click" && !released) return;
    if (!onText(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "click") done();
  };
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onUp, true);
  window.addEventListener("pointerdown", onNext, true);
  for (const t of types) window.addEventListener(t, onMouse, true);
  // A release the window never sees (the pointer was taken away): give up after a minute.
  timer = window.setTimeout(done, 60_000);
}

/** The pointercancel BookPages already handles (jsdom has no PointerEvent). */
function cancelEvent(pointerId: number): Event {
  if (typeof PointerEvent === "function")
    return new PointerEvent("pointercancel", { pointerId, bubbles: true });
  const e = new Event("pointercancel", { bubbles: true });
  Object.defineProperty(e, "pointerId", { value: pointerId });
  return e;
}

export interface HoldSelectOptions {
  /** The text (`.reader-turn`): the words are its `.k-tok[data-i]`. */
  root: HTMLElement | null;
  /** Book's stage (`.book`), which gets the pointercancel; null in Scroll. */
  stage: () => HTMLElement | null;
  enabled: boolean;
  /**
   * The words a selection may cover: in Book the words on screen. Null while they are not known
   * (Book before its first report): no hold starts then, so a selection never reaches a hidden
   * page.
   */
  bounds: SelBounds | null;
  /** The selection as the hold makes it, and each time the held finger extends it. */
  onSelect: (sel: Sel) => void;
  /**
   * A hold (not a mouse drag) on word `i` is someone else's when this returns true (a highlight
   * opens its bar): no selection starts, and the rest of the gesture still reaches nothing.
   */
  takeHold?: (i: number) => boolean;
}

/**
 * Press and hold to select. Returns `busy` while the finger or mouse that made the selection is
 * still down (the selection bar waits for it).
 */
export function useHoldSelect(opts: HoldSelectOptions): { busy: boolean } {
  const latest = useRef(opts);
  useLayoutEffect(() => {
    latest.current = opts;
  });
  const [busy, setBusy] = useState(false);
  const { root, enabled } = opts;

  useEffect(() => {
    const el = root;
    if (!el || !enabled) return;
    let press: {
      id: number;
      x: number;
      y: number;
      i: number;
      word: HTMLElement;
      mouse: boolean;
      timer: number;
      held: boolean;
      taken: boolean;
    } | null = null;
    /** Our own pointercancel is on its way to the book: let it through. */
    let cancelling = false;
    const inBounds = (i: number) => {
      const b = latest.current.bounds;
      return b !== null && i >= b.min && i <= b.max;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (press?.held) e.preventDefault();
    };
    const unpress = () => {
      if (!press) return;
      el.removeEventListener("touchmove", onTouchMove);
      window.clearTimeout(press.timer);
      press.word.removeAttribute("data-pressing");
      press = null;
    };
    const extendTo = (i: number | null) => {
      const b = latest.current.bounds;
      if (!press || i === null || b === null) return;
      latest.current.onSelect(extendSel({ first: press.i, last: press.i }, "end", i, b));
    };
    /** The hold fired (or the mouse dragged on to another word): the selection starts. */
    const begin = (byHold = false) => {
      const p = press;
      if (!p) return;
      window.clearTimeout(p.timer);
      p.held = true;
      p.word.removeAttribute("data-pressing");
      if (!p.mouse) navigator.vibrate?.(10);
      // The book's own cancel: it drops the swipe it was ready to start.
      const stage = latest.current.stage();
      if (stage) {
        cancelling = true;
        try {
          stage.dispatchEvent(cancelEvent(p.id));
        } finally {
          cancelling = false;
        }
      }
      swallowClickAfter(p.id);
      window.addEventListener("pointermove", onHeldMove, true);
      window.addEventListener("pointerup", onHeldUp, true);
      window.addEventListener("pointercancel", onHeldCancel, true);
      // A release the window never sees (it lost focus, the app went to the background).
      window.addEventListener("blur", end);
      document.addEventListener("visibilitychange", end);
      setBusy(true);
      p.taken = byHold && latest.current.takeHold?.(p.i) === true;
      if (!p.taken) latest.current.onSelect({ first: p.i, last: p.i });
    };
    const end = () => {
      el.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("pointermove", onHeldMove, true);
      window.removeEventListener("pointerup", onHeldUp, true);
      window.removeEventListener("pointercancel", onHeldCancel, true);
      window.removeEventListener("blur", end);
      document.removeEventListener("visibilitychange", end);
      press = null;
      setBusy(false);
    };
    // While held, the gesture's moves and release are the selection's alone.
    const onHeldMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      e.stopPropagation();
      if (!press.taken) extendTo(wordAt(el, e.clientX, e.clientY));
    };
    const onHeldUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      e.stopPropagation();
      end();
    };
    const onHeldCancel = (e: PointerEvent) => {
      if (cancelling || !press || e.pointerId !== press.id) return;
      end();
    };

    const onDown = (e: PointerEvent) => {
      // A second finger while one holds: the held gesture goes on (and ends with its own lift).
      if (press?.held) return;
      unpress();
      if (!e.isPrimary || e.button !== 0) return;
      const word = (e.target as Element).closest<HTMLElement>(WORD);
      if (!word || !el.contains(word)) return;
      const i = Number(word.dataset["i"]);
      if (!inBounds(i)) return;
      word.setAttribute("data-pressing", "");
      // Only while a word is pressed: the text scrolls with no listener in its way otherwise.
      el.addEventListener("touchmove", onTouchMove, { passive: false });
      press = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        i,
        word,
        mouse: e.pointerType === "mouse",
        timer: window.setTimeout(() => begin(true), LONG_PRESS_MS),
        held: false,
        taken: false,
      };
    };
    const onMove = (e: PointerEvent) => {
      const p = press;
      if (!p || p.held || e.pointerId !== p.id) return;
      if (p.mouse) {
        // A mouse selects by dragging: once it reaches another word, at once.
        const j = wordAt(el, e.clientX, e.clientY);
        if (j !== null && j !== p.i && inBounds(j)) {
          begin();
          extendTo(j);
        }
        return;
      }
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) >= MOVE_PX) unpress();
    };
    const onUp = (e: PointerEvent) => {
      if (press && !press.held && e.pointerId === press.id) unpress();
    };
    // While a word is pressed, the phone neither selects the text nor opens its copy menu, and
    // a held finger extends the selection instead of scrolling.
    const onNative = (e: Event) => {
      if (press) e.preventDefault();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("contextmenu", onNative);
    el.addEventListener("selectstart", onNative);
    return () => {
      unpress();
      end();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("contextmenu", onNative);
      el.removeEventListener("selectstart", onNative);
    };
  }, [root, enabled]);

  return { busy };
}
