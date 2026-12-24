import {
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { SegmentPlan } from "@app/core";
import { pageShift } from "./heldPage.js";

/** On a phone the reading controls go again after this long without a touch on them. */
const CONTROLS_IDLE_MS = 4000;
/** On a computer the bar's reading tools fade after this long without the mouse or a key. */
const TOOLS_IDLE_MS = 3000;
const READING_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  " ",
  "PageUp",
  "PageDown",
]);
/** A phone-sized window: the reader opens there with its controls hidden. */
export const phoneWide = () =>
  window.matchMedia?.("(max-width: 699px), (max-height: 559px)").matches === true;

/**
 * Show grammar's ‹ › moved the text: the phone's bars stay until a touch, the wheel or a key that
 * is not on the chip. Its caller sets it.
 */
export function useKeptBars() {
  const kept = useRef(false);
  useEffect(() => {
    const drop = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest(".gfocus"))) kept.current = false;
    };
    const events = ["pointerdown", "wheel", "keydown"] as const;
    for (const name of events) window.addEventListener(name, drop, true);
    return () => {
      for (const name of events) window.removeEventListener(name, drop, true);
    };
  }, []);
  return kept;
}

/** The bar, its ⋯ and its bookmark button (null without bookmarks on this device). */
export interface BarRefs {
  barRef: RefObject<HTMLElement | null>;
  moreRef: RefObject<HTMLButtonElement | null>;
  ribbonRef: RefObject<HTMLButtonElement | null>;
}

/** The reader's bars: whether they show, where the floats stand without them, and their timers. */
export function useBars({
  flow,
  book,
  complete,
  readingFocus,
  canBookmark,
  plan,
  pageRef,
}: {
  /** The text shows as a flow (Book or Scroll), not plain while it is analyzed. */
  flow: boolean;
  book: boolean;
  /** The finish screen shows. */
  complete: boolean;
  readingFocus: boolean;
  canBookmark: boolean;
  plan: SegmentPlan | undefined;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  const barRef = useRef<HTMLElement>(null);
  const marginRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const ribbonRef = useRef<HTMLButtonElement>(null);
  /** A menu or a sheet is open, so the bar stays. */
  const toolsInUse = useCallback(
    () =>
      barRef.current?.querySelector('[aria-expanded="true"]') != null ||
      document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]') !== null,
    [],
  );
  /**
   * The reading controls: hidden by a tap in the middle of the page, and on a phone hidden when
   * the reader opens and again after a page turn or a few seconds. What stays is the paper's margin
   * rows: the title with Reading controls (⋯), and the page with the time left.
   */
  const [bare, setBare] = useState(phoneWide);
  // Not on the finish screen: it is a normal page that scrolls, with the credit at its end.
  // Scroll has the book's margin row and quiet controls too.
  useEffect(() => {
    if (!flow || complete) return;
    const root = document.documentElement;
    root.dataset["book"] = "";
    // Focus mode takes the bar away itself and keeps the scrub line.
    if (bare && !readingFocus) {
      root.dataset["bookBare"] = "";
      // The bar goes with the button that had the focus: Reading controls (⋯) has it then.
      if (barRef.current?.contains(document.activeElement))
        marginRef.current
          ?.querySelector<HTMLElement>(".book-margin-more")
          ?.focus({ preventScroll: true });
    }
    return () => {
      delete root.dataset["book"];
      delete root.dataset["bookBare"];
    };
  }, [flow, bare, complete, readingFocus]);
  // Bars down: ⋯ and the ribbon float where the bar has them, so nothing moves (on a phone
  // reader.css moves them up into the camera band). The bar keeps its layout while it is slid away,
  // so its buttons are measured there, its slide taken off.
  const [floatAt, setFloatAt] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    // Focus mode takes the bar away: the floats fade out where they stand.
    if (!flow || !bare || complete || readingFocus) return;
    /** How far an element is moved by its slide or fade-in right now. */
    const shift = (el: Element) => {
      const t = getComputedStyle(el).transform;
      const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
      return { x: m?.m41 ?? 0, y: m?.m42 ?? 0 };
    };
    const place = () => {
      const el = marginRef.current;
      const bar = barRef.current;
      if (!el || !bar) return;
      const s = shift(el);
      const box = el.getBoundingClientRect();
      // The page moved up for the keyboard (heldPage.ts) takes the margin row with it, not the bar.
      const margin = { left: box.left - s.x, top: box.top - s.y + pageShift(pageRef.current) };
      const slide = shift(bar);
      const vars: Record<string, string> = {};
      let leftmost = box.width;
      for (const [name, button] of [
        ["more", moreRef.current],
        ["ribbon", ribbonRef.current],
      ] as const) {
        // No ribbon without bookmarks on this device.
        if (!button) continue;
        const r = button.getBoundingClientRect();
        // Not laid out (no layout yet): the float keeps its own corner.
        if (!r.width) {
          setFloatAt(null);
          return;
        }
        vars[`--float-${name}-x`] = `${r.left - slide.x - margin.left}px`;
        vars[`--float-${name}-y`] = `${r.top - slide.y - margin.top}px`;
        vars[`--float-${name}-w`] = `${r.width}px`;
        vars[`--float-${name}-h`] = `${r.height}px`;
        leftmost = Math.min(leftmost, r.left - slide.x - margin.left);
      }
      // On a computer the title stands in the bar's row, right of the sidebar and under a notice.
      const row = bar.getBoundingClientRect();
      vars["--float-bar-x"] = `${row.left - slide.x - margin.left}px`;
      vars["--float-bar-y"] = `${row.top - slide.y - margin.top}px`;
      // The title's room ends 8 px before the float's first button.
      vars["--float-reserve"] = `${box.width - leftmost + 8}px`;
      setFloatAt(vars);
    };
    place();
    // Again when the bar's buttons settle: the window or the bar resized, the fonts loaded.
    window.addEventListener("resize", place);
    const bar = barRef.current;
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    if (bar) seen?.observe(bar);
    let live = true;
    void document.fonts?.ready.then(() => live && place());
    return () => {
      live = false;
      window.removeEventListener("resize", place);
      seen?.disconnect();
    };
  }, [flow, bare, complete, book, readingFocus, canBookmark, plan, pageRef]);
  // On a phone the controls go again after a few seconds without a touch on them, unless a menu
  // or a sheet of theirs is open, or one of them has the keyboard's focus. A menu closed by
  // touch gives the focus back to its button, which holds nothing.
  useEffect(() => {
    if (!flow || bare || !phoneWide()) return;
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (toolsInUse() || barRef.current?.querySelector(":focus-visible")) later();
        else setBare(true);
      }, CONTROLS_IDLE_MS);
    };
    later();
    // A touch on the bar, or on Show grammar's chip, which goes with it.
    const touched = (e: Event) => {
      const on = e.target;
      if (on instanceof Element && (barRef.current?.contains(on) || on.closest(".gfocus"))) later();
    };
    window.addEventListener("pointerdown", touched);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", touched);
    };
  }, [flow, bare, toolsInUse]);
  // On a computer the bar's reading tools fade after a few seconds of reading and come back on
  // a mouse move near the top or any key; the way back stays.
  useEffect(() => {
    if (phoneWide()) return;
    const root = document.documentElement;
    let timer = 0;
    const calm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (toolsInUse()) calm();
        else root.dataset["readerCalm"] = "";
      }, TOOLS_IDLE_MS);
    };
    const wake = () => {
      delete root.dataset["readerCalm"];
      calm();
    };
    // The keys that turn pages are reading, not asking for the tools.
    const key = (e: KeyboardEvent) => {
      if (!READING_KEYS.has(e.key)) wake();
    };
    const move = (e: MouseEvent) => {
      if (e.clientY < 120 || !("readerCalm" in root.dataset)) wake();
    };
    calm();
    window.addEventListener("mousemove", move);
    window.addEventListener("keydown", key);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("keydown", key);
      delete root.dataset["readerCalm"];
    };
  }, [toolsInUse]);
  /** A tap in the middle of the page. In focus mode there are no bars to hide or show. */
  const toggleBars = () => {
    if (!readingFocus) setBare((v) => !v);
  };
  const focusMore = useRef(false);
  /** Reading controls (⋯). Pressed with the keyboard, the focus goes on to the bar's own ⋯. */
  const showBars = (e: ReactMouseEvent<HTMLButtonElement>) => {
    focusMore.current = e.detail === 0 && document.activeElement === e.currentTarget;
    setBare(false);
  };
  useEffect(() => {
    if (bare || !focusMore.current) return;
    focusMore.current = false;
    moreRef.current?.focus({ preventScroll: true });
  }, [bare]);
  return {
    bare,
    setBare,
    toggleBars,
    showBars,
    floatAt,
    marginRef,
    barRefs: { barRef, moreRef, ribbonRef } satisfies BarRefs,
  };
}
