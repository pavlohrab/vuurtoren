/**
 * The word panel as a bottom sheet below 900px: it opens at a small peek (the word with its
 * article, the short meaning, play, and the two main buttons: `.k-inspector-peek`), a drag up
 * (or the handle) expands it to the full details, a drag down goes back to the peek and then
 * closes it, and a tap outside it closes it (a tap on another word just shows that word).
 * Wider screens keep the side panel: nothing here runs there.
 *
 * The peek's height is measured, not guessed: the bottom of `.k-inspector-peek` in the sheet,
 * a gap, and the sheet's bottom padding (`--safe-bottom`), so the buttons always end above the
 * gesture line. It is written to `--sheet-peek` on the panel. While a word loads the card opens
 * at the last word's peek, so it grows once rather than in steps.
 *
 * Between the peek and the full card the card follows the finger all the way (cardMorph.ts moves
 * its parts from one layout to the other as it goes), and gives way a little past its top.
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadingPeek, type Morph, prepareMorph, sheetYForDrag, startMorph } from "./cardMorph.js";

export type SheetSize = "peek" | "full";

const SHEET_QUERY = "(max-width: 899px)";
/** Space (px) between the peek's buttons and the bottom of the sheet's visible part. */
const PEEK_GAP = 16;
/** Without a peek part (loading, an error) the sheet shows at most this share of the screen. */
const PEEK_FALLBACK = 0.3;
/** The first card waits out of sight this long (ms) for its word, so it rises once. */
const LOADING_HOLD = 1200;
/** The last card's peek, as a guess for the next while it loads, is at most this share. */
const LAST_PEEK_CAP = 0.75;
/** A drag this far (px) is a decision; less springs back. */
const DRAG_DECIDES = 56;
/** A flick this fast (px/ms) at the end decides too, if it moved at least FLICK_MIN px that way. */
const FLICK_SPEED = 0.5;
const FLICK_MIN = 12;
/** Taps on these keep the sheet open: other words, and menus the sheet opened. */
const KEEP_OPEN = [
  ".k-tok",
  ".k-word-chip",
  ".k-sbs",
  "[data-radix-popper-content-wrapper]",
  "[role=dialog]",
  "[role=menu]",
].join(",");

/**
 * What a let-go does: `dy` how far (px, down positive), `speed` how fast at the end (px/ms).
 */
export function sheetAfterDrag(
  size: SheetSize,
  dy: number,
  speed: number,
): "full" | "peek" | "close" | "stay" {
  // Far enough, or a quick flick the same way (a fast 40 px flick sprang back).
  const up = dy <= -DRAG_DECIDES || (dy <= -FLICK_MIN && speed <= -FLICK_SPEED);
  const down = dy >= DRAG_DECIDES || (dy >= FLICK_MIN && speed >= FLICK_SPEED);
  if (up) return "full";
  if (down) return size === "full" ? "peek" : "close";
  return "stay";
}

/** The last peek a card measured: the next card opens there while its word loads. */
let lastPeek: number | null = null;

/** A new visit: the next card has no last peek to open at (tests start each one so). */
export function forgetLastPeek(): void {
  lastPeek = null;
}

function isSheet(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(SHEET_QUERY).matches;
}

/** How far (px) below its full place the card rests at `size` (index.css: --sheet-rest). */
function restBelowFull(el: HTMLElement, size: SheetSize): number {
  if (size === "full") return 0;
  const h = el.offsetHeight;
  const measured = parseFloat(el.style.getPropertyValue("--sheet-peek"));
  const peek = Number.isFinite(measured) ? measured : window.innerHeight * PEEK_FALLBACK;
  return h - Math.min(h, peek);
}

/** The card's move between its layouts, under a finger or on its own. */
interface Run {
  m: Morph;
  to: SheetSize;
  /** Where it is heading now: `to`, or back. */
  target: SheetSize;
  /** Where the card was when the finger now on it took it (px below its full place). */
  base: number;
}

/** Shared by the drags and the handle: the move under way, and the layers a finger gave. */
interface Moving {
  /** The open sheet (null while closed). */
  el: HTMLElement | null;
  /** A finger is on the card: the handle and the keys wait. */
  finger: boolean;
  run: Run | null;
  unlayer: (() => void) | null;
}

/** The first card waits below the screen (index.css), or not. */
function waitBelow(el: HTMLElement, on: boolean): void {
  if (on) el.dataset["sheetWait"] = "";
  else delete el.dataset["sheetWait"];
}

/** The card is no longer dragged or moved: the drag's marks and the layers go. */
function letGo(el: HTMLElement, moving: Moving): void {
  delete el.dataset["dragging"];
  el.style.removeProperty("--sheet-drag");
  moving.unlayer?.();
  moving.unlayer = null;
}

/** Play `run` on to `target` from where the card is; `landed` once there (not if taken over). */
function playTo(
  el: HTMLElement,
  moving: Moving,
  run: Run,
  target: SheetSize,
  speed: number,
  landed: (size: SheetSize) => void,
): void {
  run.target = target;
  void run.m.finish(target === run.to, speed).then((ok) => {
    if (!ok || moving.run !== run) return;
    moving.run = null;
    letGo(el, moving);
    landed(target);
  });
}

/** The card's own move to `to` (the handle, a button): a move under way turns there instead. */
function moveSheet(
  moving: Moving,
  now: SheetSize,
  to: SheetSize,
  landed: (size: SheetSize) => void,
): void {
  const el = moving.el;
  const run = moving.run;
  if (moving.finger) return;
  if (el && run) {
    run.m.stop();
    playTo(el, moving, run, to, 0, landed);
    return;
  }
  if (now === to) return;
  const m = el && isSheet() ? startMorph(el, to) : null;
  if (!el || !m) {
    landed(to);
    return;
  }
  el.dataset["dragging"] = "";
  const next: Run = { m, to, target: to, base: m.y };
  moving.run = next;
  playTo(el, moving, next, to, 0, landed);
}

export function useBottomSheet(
  panel: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void,
): { size: SheetSize; toggle: () => void; expand: () => void } {
  const [size, setSize] = useState<SheetSize>("peek");
  // Every opening starts at the peek (adjusted while rendering, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSize("peek");
  }
  const sizeRef = useRef(size);
  useLayoutEffect(() => {
    sizeRef.current = size;
  }, [size]);
  const moving = useRef<Moving>({ el: null, finger: false, run: null, unlayer: null });
  /** The open card's peek measure (below), for its return to the peek. */
  const measurePeek = useRef<(() => void) | null>(null);

  // The peek's height, measured from its content (and again whenever the content changes).
  useEffect(() => {
    const el = panel.current;
    if (!el || !open) return;
    const openedAt = performance.now();
    /** The wait for the first word is over (the timer below), whatever the clock says. */
    let holdOver = false;
    const measure = () => {
      if (!isSheet()) {
        el.style.removeProperty("--sheet-peek");
        return;
      }
      // The peek is measured at the peek, with the card at rest. Back there it is measured again.
      if (el.dataset["sheet"] !== "peek" || moving.current.run) return;
      const top = el.getBoundingClientRect().top;
      const offset = el.querySelector(".inspector-scroll")?.scrollTop ?? 0;
      const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      const peek = el.querySelector(".k-inspector-peek");
      // At full the peek part has no box of its own (`display: contents`): the last height stays.
      if (peek && peek.getClientRects().length === 0) return;
      const end = peek ?? el.querySelector(".inspector-body");
      if (!end) return;
      let height = end.getBoundingClientRect().bottom - top + offset + PEEK_GAP + pad;
      if (!peek) {
        const holding = !holdOver && performance.now() - openedAt < LOADING_HOLD;
        const guess = loadingPeek(
          height,
          lastPeek,
          holding,
          window.innerHeight * PEEK_FALLBACK,
          window.innerHeight * LAST_PEEK_CAP,
        );
        // The first card of a visit waits below the screen for its word (index.css), so it rises
        // once. Its peek stays the usual guess meanwhile, which the page keeps the word clear of.
        if (guess === null) {
          waitBelow(el, true);
          return;
        }
        height = guess;
      }
      waitBelow(el, false);
      if (height <= 0) return;
      if (peek) lastPeek = Math.ceil(height);
      el.style.setProperty("--sheet-peek", `${Math.ceil(height)}px`);
    };
    measure();
    measurePeek.current = measure;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    const body = el.querySelector(".inspector-body");
    if (ro && body) ro.observe(body);
    window.addEventListener("resize", measure);
    // A word that never comes (an error) still shows its card once the hold is over.
    const late = window.setTimeout(() => {
      holdOver = true;
      measure();
    }, LOADING_HOLD);
    return () => {
      window.clearTimeout(late);
      measurePeek.current = null;
      waitBelow(el, false);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, panel]);

  // Back at the peek, the peek is measured again (the word may have changed at full).
  useEffect(() => {
    if (size === "peek") measurePeek.current?.();
  }, [size]);

  // Back at the peek, the details start from their top again.
  useEffect(() => {
    if (size !== "peek") return;
    const scroll = panel.current?.querySelector(".inspector-scroll");
    if (scroll) scroll.scrollTop = 0;
  }, [size, panel]);

  // A tap outside the sheet closes it. Not the tap that opened it: a row or a card opens its
  // word on the click, and that same click reaches here once the sheet is open.
  useEffect(() => {
    if (!open) return;
    const openedAt = performance.now();
    const onClick = (e: MouseEvent) => {
      if (e.timeStamp < openedAt) return;
      const el = panel.current;
      const target = e.target as Element | null;
      // Where the tap was when it happened: a word tapped in the card re-renders it at once
      // (doen → its card), so the target may already be gone from the sheet by now.
      if (!el || !target || !isSheet() || e.composedPath().includes(el)) return;
      if (target.closest(KEEP_OPEN)) return;
      close();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open, close, panel]);

  // Drags: on the handle and head always; on the body when it is at its top (or in the peek).
  useEffect(() => {
    const el = panel.current;
    if (!el || !open) return;
    let start: { y: number; id: number } | null = null;
    let dy = 0;
    const mv = moving.current;
    mv.el = el;
    /** The finger took a move under way: the size it was nearest to. */
    let grabbed: SheetSize | null = null;
    /** The last two moves, for the speed at the end. */
    let trail: { y: number; t: number }[] = [];
    const layer = () => {
      mv.unlayer?.();
      mv.unlayer = prepareMorph(el);
    };
    const onDown = (e: PointerEvent) => {
      // A second finger during a drag: the first keeps the card.
      if (!isSheet() || e.button !== 0 || start) return;
      const run = mv.run;
      grabbed = null;
      if (run) {
        // A finger on the moving card takes it from where it is.
        run.base = run.m.stop();
        const near = Math.abs(run.base - run.m.yTo) < Math.abs(run.base - run.m.yFrom);
        grabbed = near ? run.to : run.to === "full" ? "peek" : "full";
      } else {
        const target = e.target as Element;
        const grip = !!target.closest(".sheet-grip, .inspector-head");
        const body = el.querySelector(".inspector-scroll");
        const atTop = !body || body.scrollTop <= 0;
        if (!grip && !(sizeRef.current === "peek" || atTop)) return;
        if (!grip && target.closest("button, a, input, select, textarea, [role=slider]")) return;
        // A quick flick must not wait for the card to be painted in pieces: layers now.
        layer();
      }
      start = { y: e.clientY, id: e.pointerId };
      mv.finger = true;
      dy = 0;
      trail = [{ y: e.clientY, t: e.timeStamp }];
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      dy = e.clientY - start.y;
      trail = [...trail.slice(-1), { y: e.clientY, t: e.timeStamp }];
      if (!mv.run) {
        const body = el.querySelector(".inspector-scroll");
        // Scrolling the full details up is a scroll, not a drag.
        if (sizeRef.current === "full" && dy < 0) return;
        if (sizeRef.current === "full" && dy > 0 && body && body.scrollTop > 0) {
          start = null;
          mv.finger = false;
          letGo(el, mv);
          return;
        }
        if (Math.abs(dy) < 6) return;
        // Up from the peek, or down from the full card: the card changes its layout as it goes.
        const to: SheetSize | null =
          sizeRef.current === "peek" && dy < 0
            ? "full"
            : sizeRef.current === "full"
              ? "peek"
              : null;
        // The card starts its move from its rest: the pull down so far is in `dy` already.
        if (to) el.style.removeProperty("--sheet-drag");
        const m = to ? startMorph(el, to) : null;
        if (m && to) mv.run = { m, to, target: to, base: m.y };
      }
      el.dataset["dragging"] = "";
      const run = mv.run;
      if (run) run.m.set(sheetYForDrag(run.base, dy));
      else {
        // Down from the peek (toward closing); up, never past the full card.
        const rest = restBelowFull(el, sizeRef.current);
        el.style.setProperty("--sheet-drag", `${sheetYForDrag(rest, dy) - rest}px`);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      mv.finger = false;
      const [a, b] = trail;
      // Speed of the last move, if the finger was still moving when it let go.
      const speed = a && b && e.timeStamp - b.t < 100 ? (b.y - a.y) / Math.max(1, b.t - a.t) : 0;
      const from = grabbed ?? sizeRef.current;
      const next = sheetAfterDrag(from, dy, speed);
      const run = mv.run;
      if (run && grabbed !== null && Math.abs(dy) < 6) {
        // A tap on the moving card: it goes on where it was going (a tap on the handle then
        // turns it around, from that direction). A drag that started the move and came back to
        // where it began springs back below.
        playTo(el, mv, run, run.target, 0, setSize);
        return;
      }
      if (run) {
        if (next === "close") {
          // Down to close: no move back to the peek first.
          mv.run = null;
          run.m.end(false);
          letGo(el, mv);
          close();
          return;
        }
        // The spring carries on at the finger's speed.
        playTo(el, mv, run, next === "stay" ? from : next, speed, setSize);
        return;
      }
      letGo(el, mv);
      if (next === "full" || next === "peek") setSize(next);
      else if (next === "close") close();
    };
    // On a touch screen the browser takes a downward swipe as a scroll and cancels the drag. With
    // the details at their top (or at the peek, where nothing scrolls) the sheet keeps it: no
    // scroll starts, so the drag above goes on and the sheet follows the finger down.
    let touchY: number | null = null;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches.length === 1 ? (e.touches[0]?.clientY ?? null) : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchY === null || !isSheet() || !e.cancelable) return;
      const y = e.touches[0]?.clientY ?? touchY;
      const body = el.querySelector(".inspector-scroll");
      const atTop = !body || body.scrollTop <= 0;
      if (sizeRef.current === "peek" || (atTop && y > touchY)) e.preventDefault();
    };
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      // Closed or gone with the card still moving (Back with a finger on it, a tap outside):
      // it ends where it started, with nothing left on it.
      const run = mv.run;
      mv.run = null;
      run?.m.end(false);
      letGo(el, mv);
      mv.finger = false;
      mv.el = null;
    };
  }, [open, close, panel]);

  /** To `to` with the card's parts moving from one layout to the other (the handle, a button). */
  const moveTo = useCallback(
    (to: SheetSize) => moveSheet(moving.current, sizeRef.current, to, setSize),
    [],
  );
  const toggle = useCallback(() => {
    const now = moving.current.run?.target ?? sizeRef.current;
    moveTo(now === "peek" ? "full" : "peek");
  }, [moveTo]);
  const expand = useCallback(() => moveTo("full"), [moveTo]);
  return { size, toggle, expand };
}
