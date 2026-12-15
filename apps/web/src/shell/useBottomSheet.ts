/**
 * The word panel as a bottom sheet below 900px: it opens at a small peek (the word with its
 * article, the short meaning, play, and the two main buttons: `.k-inspector-peek`), a drag up
 * (or the handle) expands it to the full details, a drag down goes back to the peek and then
 * closes it, and a tap outside it closes it (a tap on another word just shows that word).
 * Wider screens keep the side panel: nothing here runs there.
 *
 * The peek's height is measured, not guessed: the bottom of `.k-inspector-peek` in the sheet,
 * a gap, and the sheet's bottom padding (`--safe-bottom`), so the buttons always end above the
 * gesture line. It is written to `--sheet-peek` on the panel.
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type SheetSize = "peek" | "full";

const SHEET_QUERY = "(max-width: 899px)";
/** Space (px) between the peek's buttons and the bottom of the sheet's visible part. */
const PEEK_GAP = 16;
/** Without a peek part (loading, an error) the sheet shows at most this share of the screen. */
const PEEK_FALLBACK = 0.3;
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

function isSheet(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(SHEET_QUERY).matches;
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

  // The peek's height, measured from its content (and again whenever the content changes).
  useEffect(() => {
    const el = panel.current;
    if (!el || !open) return;
    const measure = () => {
      if (!isSheet()) {
        el.style.removeProperty("--sheet-peek");
        return;
      }
      const top = el.getBoundingClientRect().top;
      const offset = el.querySelector(".inspector-scroll")?.scrollTop ?? 0;
      const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      const peek = el.querySelector(".k-inspector-peek");
      // At full the peek part has no box of its own (`display: contents`): the last height stays.
      if (peek && peek.getClientRects().length === 0) return;
      const end = peek ?? el.querySelector(".inspector-body");
      if (!end) return;
      let height = end.getBoundingClientRect().bottom - top + offset + PEEK_GAP + pad;
      if (!peek) height = Math.min(height, window.innerHeight * PEEK_FALLBACK);
      if (height <= 0) return;
      el.style.setProperty("--sheet-peek", `${Math.ceil(height)}px`);
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const body = el.querySelector(".inspector-body");
    if (ro && body) ro.observe(body);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, panel]);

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
    /** The last two moves, for the speed at the end. */
    let trail: { y: number; t: number }[] = [];
    const onDown = (e: PointerEvent) => {
      if (!isSheet() || e.button !== 0) return;
      const target = e.target as Element;
      const grip = !!target.closest(".sheet-grip, .inspector-head");
      const body = el.querySelector(".inspector-scroll");
      const atTop = !body || body.scrollTop <= 0;
      if (!grip && !(sizeRef.current === "peek" || atTop)) return;
      if (!grip && target.closest("button, a, input, select, textarea, [role=slider]")) return;
      start = { y: e.clientY, id: e.pointerId };
      dy = 0;
      trail = [{ y: e.clientY, t: e.timeStamp }];
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      dy = e.clientY - start.y;
      trail = [...trail.slice(-1), { y: e.clientY, t: e.timeStamp }];
      const body = el.querySelector(".inspector-scroll");
      // Scrolling the full details up is a scroll, not a drag.
      if (sizeRef.current === "full" && dy < 0) return;
      if (sizeRef.current === "full" && dy > 0 && body && body.scrollTop > 0) {
        start = null;
        return;
      }
      if (Math.abs(dy) < 6) return;
      el.dataset["dragging"] = "";
      el.style.setProperty("--sheet-drag", `${Math.max(dy, -120)}px`);
    };
    const onUp = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      delete el.dataset["dragging"];
      el.style.removeProperty("--sheet-drag");
      const [a, b] = trail;
      // Speed of the last move, if the finger was still moving when it let go.
      const speed = a && b && e.timeStamp - b.t < 100 ? (b.y - a.y) / Math.max(1, b.t - a.t) : 0;
      const next = sheetAfterDrag(sizeRef.current, dy, speed);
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
    };
  }, [open, close, panel]);

  const toggle = useCallback(() => setSize((s) => (s === "peek" ? "full" : "peek")), []);
  const expand = useCallback(() => setSize("full"), []);
  return { size, toggle, expand };
}
