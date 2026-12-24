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
 * at the last word's peek, so it grows once.
 *
 * Between the peek and the full card the card follows the finger all the way (cardMorph.ts moves
 * its parts from one layout to the other as it goes), and gives way a little past its top.
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  loadingPeek,
  type Morph,
  PEEK_FALLBACK,
  prepareMorph,
  restBelowFull,
  sheetYForDrag,
  startMorph,
} from "./cardMorph.js";

export type SheetSize = "peek" | "full";

const SHEET_QUERY = "(max-width: 899px)";
/** Space (px) between the peek's buttons and the bottom of the sheet's visible part. */
const PEEK_GAP = 16;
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
  "[role=alertdialog]",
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

/** With the new word card in it the panel is a column at every width: on a phone that is a sheet of its own. */
function isSheet(el: HTMLElement | null): boolean {
  if (el?.querySelector(".k-wc")) return false;
  return typeof window !== "undefined" && !!window.matchMedia?.(SHEET_QUERY).matches;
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

/**
 * The card's move to `to` starts (cardMorph.ts). A first card still waiting below the screen
 * comes up with it: index.css would hold it there once the move is over.
 */
function beginMorph(el: HTMLElement, to: SheetSize): Morph | null {
  const m = startMorph(el, to);
  if (m) waitBelow(el, false);
  return m;
}

/** The card is no longer dragged or moved: the drag's marks and the layers go. */
function letGo(el: HTMLElement, moving: Moving): void {
  delete el.dataset["dragging"];
  el.style.removeProperty("--sheet-drag");
  moving.unlayer?.();
  moving.unlayer = null;
}

/** Play `run` on to `target` from where the card is; `landed` once there, unless it is taken over. */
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

/** The card's own move to `to` (the handle, a button): a move under way turns toward `to`. */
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
  const m = el && isSheet(el) ? beginMorph(el, to) : null;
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
    let openedAt = performance.now();
    /** The wait for the word is over (the timer below), whatever the clock says. */
    let holdOver = false;
    let late = 0;
    /** The card showed a word's peek: its peek part going means another word is loading. */
    let hadPeek = false;
    // A word that never comes (an error) still shows its card once the hold is over.
    const hold = () => {
      openedAt = performance.now();
      holdOver = false;
      window.clearTimeout(late);
      late = window.setTimeout(() => {
        holdOver = true;
        measure();
      }, LOADING_HOLD);
    };
    const measure = () => {
      if (!isSheet(el)) {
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
      if (peek) hadPeek = true;
      else if (hadPeek) {
        // Another word in the open card: it loads at this word's peek, as the first one did.
        hadPeek = false;
        hold();
      }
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
    hold();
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
      if (!el || !target || !isSheet(el) || e.composedPath().includes(el)) return;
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
    /** The finger is on a control in the moving card: the card holds still under it. */
    let still = false;
    const layer = () => {
      mv.unlayer?.();
      mv.unlayer = prepareMorph(el);
    };
    /** The element holding the finger's pointer (its moves and let-go come there). */
    let held: Element | null = null;
    /** The finger `id` is still down on the card, as far as the card can tell. */
    const holds = (id: number) => !held || held.hasPointerCapture(id);
    /**
     * The card itself takes the finger's pointer: once it is dragged (its click then comes to the
     * card, not the handle), or when the part holding it is re-rendered away under the finger.
     */
    const holdOnCard = (id: number) => {
      if (held === el) return;
      try {
        el.setPointerCapture(id);
        held = el.hasPointerCapture(id) ? el : null;
      } catch {
        held = null;
      }
    };
    /** The card moved under the finger: the click that ends it is not a tap. */
    let dragged = false;
    /** After a drag, the next click is eaten, so the handle does not undo the drag. */
    let uneat: (() => void) | null = null;
    const eatNextClick = () => {
      uneat?.();
      const eat = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        uneat?.();
      };
      // A drag that ends with no click (touch): the next press keeps its own.
      const off = () => uneat?.();
      window.addEventListener("click", eat, true);
      window.addEventListener("pointerdown", off, true);
      uneat = () => {
        window.removeEventListener("click", eat, true);
        window.removeEventListener("pointerdown", off, true);
        uneat = null;
      };
    };
    const onDown = (e: PointerEvent) => {
      if (!isSheet(el) || e.button !== 0) return;
      if (start) {
        // A second finger during a drag: the first keeps the card. The same pointer down again,
        // or a first finger the card no longer holds: that drag's let-go never came.
        if (start.id !== e.pointerId && holds(start.id)) return;
        letGoAt(e.timeStamp);
      }
      const run = mv.run;
      const target = e.target as Element;
      const grip = !!target.closest(".sheet-grip, .inspector-head");
      // Buttons, links and fields keep their press: no drag starts on them.
      const control =
        !grip && !!target.closest("button, a, input, select, textarea, [role=slider]");
      grabbed = null;
      still = false;
      if (run) {
        // A finger on the moving card takes it from where it is. On a control it only stops it
        // there; the card goes on at the let-go, as after a tap.
        run.base = run.m.stop();
        const near = Math.abs(run.base - run.m.yTo) < Math.abs(run.base - run.m.yFrom);
        grabbed = near ? run.to : run.to === "full" ? "peek" : "full";
        still = control;
      } else {
        const body = el.querySelector(".inspector-scroll");
        const atTop = !body || body.scrollTop <= 0;
        if (!grip && !(sizeRef.current === "peek" || atTop)) return;
        if (control) return;
        // A quick flick must not wait for the card to be painted in pieces: layers now.
        layer();
      }
      start = { y: e.clientY, id: e.pointerId };
      mv.finger = true;
      // Its let-go comes here even off the window; a lost hold (lostpointercapture) ends the drag.
      held = e.target instanceof Element ? e.target : null;
      try {
        held?.setPointerCapture(e.pointerId);
        // Only a hold the card can see tells it the finger is gone.
        if (!held?.hasPointerCapture(e.pointerId)) held = null;
      } catch {
        held = null;
      }
      dy = 0;
      dragged = false;
      trail = [{ y: e.clientY, t: e.timeStamp }];
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id || still) return;
      if (held && !held.isConnected) holdOnCard(start.id);
      dy = e.clientY - start.y;
      trail = [...trail.slice(-1), { y: e.clientY, t: e.timeStamp }];
      if (!mv.run) {
        const body = el.querySelector(".inspector-scroll");
        // Up on the full details scrolls them.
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
        const m = to ? beginMorph(el, to) : null;
        if (m && to) mv.run = { m, to, target: to, base: m.y };
      }
      el.dataset["dragging"] = "";
      if (Math.abs(dy) >= 6) {
        dragged = true;
        holdOnCard(start.id);
      }
      const run = mv.run;
      if (run) run.m.set(sheetYForDrag(run.base, dy));
      else {
        // Down from the peek (toward closing); up, never past the full card.
        const rest = restBelowFull(el, sizeRef.current);
        el.style.setProperty("--sheet-drag", `${sheetYForDrag(rest, dy) - rest}px`);
      }
    };
    /** The finger is off the card at time `t`: the card goes where the drag says. */
    const letGoAt = (t: number) => {
      start = null;
      held = null;
      mv.finger = false;
      const [a, b] = trail;
      // Speed of the last move, if the finger was still moving when it let go.
      const speed = a && b && t - b.t < 100 ? (b.y - a.y) / Math.max(1, b.t - a.t) : 0;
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
    // Up or cancelled. A drag's click is eaten, so only a tap reaches the handle.
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      if (e.type === "pointerup" && dragged) eatNextClick();
      letGoAt(e.timeStamp);
    };
    // A hold lost: the finger is gone, unless the card took it over (the old holder hears that)
    // or the part holding it was re-rendered away (the card takes it then).
    const onLost = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      if (held && e.target !== held) {
        if (held.isConnected) return;
        holdOnCard(start.id);
        if (held) return;
      }
      letGoAt(e.timeStamp);
    };
    // The window left with a finger down: no let-go will come.
    const onBlur = (e: Event) => {
      if (start) letGoAt(e.timeStamp);
    };
    // On a touch screen the browser takes a downward swipe as a scroll and cancels the drag. With
    // the details at their top (or at the peek, where nothing scrolls) the sheet keeps it: no
    // scroll starts, so the drag above goes on and the sheet follows the finger down.
    let touchY: number | null = null;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches.length === 1 ? (e.touches[0]?.clientY ?? null) : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchY === null || !isSheet(el) || !e.cancelable) return;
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
    window.addEventListener("lostpointercapture", onLost);
    window.addEventListener("blur", onBlur);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("lostpointercapture", onLost);
      uneat?.();
      window.removeEventListener("blur", onBlur);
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
