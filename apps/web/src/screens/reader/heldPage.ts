/**
 * The reader's page keeps its height while a field in the reader is in use (a note, a blank, the
 * search in Contents). The keyboard makes the window shorter, and a shorter page would be laid
 * out again: another first word on every screen, and an open note closed by it. The page instead
 * goes on under the keyboard, moved up as far as the field needs to show.
 *
 * It takes the window's own height again once the field is left and the keyboard has gone, and at
 * once when the window's width changes (the phone turned).
 */
import { type RefObject, useCallback, useEffect, useRef } from "react";
import {
  onScreenKeyboard,
  type ScreenKeyboard,
  screenKeyboard,
} from "../../platform/screenKeyboard.js";
import { barNeed } from "./annotations/SelectionBar.js";

/** Free room (px) between what shows and the keyboard. */
const MARGIN = 16;
/** The words' gap to their bar, with the bar's own to the edge (SelectionBar.tsx, GAP). */
const BAR_GAP = 20;
/**
 * The Android app gives the bottom bar's inset back a moment after the height (ms). Until then
 * the page keeps the one it had, or it would be laid out twice.
 */
const INSET_MS = 300;
/** When the field's place is checked again (ms): the bar follows the words a moment later. */
const CHECKS = [50, 250];
/** The text is laid out again by then (ms), so a jump can be made once more. */
const LAID_OUT_MS = 100;

/**
 * A jump made while the page is held: `word` shows above the keyboard, and `again` repeats the
 * jump if the window stays short and the text is laid out for it.
 */
export type HeldJump = (word: Element | null, again: () => void) => void;

/**
 * How far (px) the page moves up so `top` to `bottom` shows between `edge` and `height`. When
 * both do not fit, the `top` stays in view.
 */
export function shiftFor(
  box: { top: number; bottom: number },
  edge: number,
  height: number,
): number {
  return Math.max(0, Math.round(Math.min(box.bottom + MARGIN - height, box.top - edge)));
}

/** Where the text's room starts: under the reader's bar, or under the camera with the bar away. */
function topEdge(page: HTMLElement): number {
  const bar = document.querySelector(".rbar");
  const cs = bar && getComputedStyle(bar);
  if (bar && cs?.position === "fixed") {
    const away = document.documentElement.dataset["bookBare"] !== undefined;
    return away ? parseFloat(cs.paddingTop) || 0 : bar.getBoundingClientRect().bottom;
  }
  // The bar is inside the page's parent; focus mode takes it away.
  return Math.max(
    page.parentElement?.getBoundingClientRect().top ?? 0,
    bar?.getBoundingClientRect().bottom ?? 0,
  );
}

/** How far (px) the reader page is moved up now. */
export const pageShift = (page: HTMLElement | null): number =>
  -parseFloat(page?.style.translate.split(" ")[1] ?? "") || 0;

export function useHeldPage(
  on: boolean,
  /** The reader page. */
  pageRef: RefObject<HTMLElement | null>,
  /** The words the open note is about, on the screen. */
  noteWords: () => DOMRect | null,
): HeldJump {
  const jumped = useRef<HeldJump>(() => {});
  const words = useRef(noteWords);
  useEffect(() => {
    words.current = noteWords;
  });
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    /** The full size the page is held at, null while it is not. */
    let held: string | null = null;
    let heldHeight = 0;
    let shell: HTMLElement | null = null;
    let shift = 0;
    let insetTimer = 0;
    let checks: number[] = [];
    let again: (() => void) | null = null;

    // Set on the page and the shell, never as a variable on the root: every word of the text
    // inherits that, and a long book took 200 to 500 ms for each change.
    const move = (px: number) => {
      shift = px;
      if (pageRef.current) pageRef.current.style.translate = `0 ${-px}px`;
    };
    const stopChecks = () => {
      checks.forEach((t) => window.clearTimeout(t));
      checks = [];
    };
    const freeInset = () => {
      window.clearTimeout(insetTimer);
      insetTimer = 0;
      root.style.removeProperty("--safe-bottom");
    };
    const lower = () => {
      stopChecks();
      shift = 0;
      delete root.dataset["heldPage"];
      pageRef.current?.style.removeProperty("translate");
    };
    const free = () => {
      lower();
      held = null;
      shell?.style.removeProperty("height");
      shell?.style.removeProperty("grid-template-rows");
      shell = null;
    };
    const hold = (k: ScreenKeyboard) => {
      const key = `${k.full.width} ${k.full.height}`;
      if (held === key) return;
      // Turned while held: what was kept is of no use now.
      if (held !== null) {
        free();
        freeInset();
      }
      const el = document.querySelector<HTMLElement>(".shell");
      const height = el?.getBoundingClientRect().height;
      if (!el || !height) return;
      shell = el;
      held = key;
      heldHeight = k.full.height;
      el.style.height = el.style.gridTemplateRows = `${height}px`;
      // Still kept from the field before: that one is right, the app's may not be back yet.
      if (insetTimer) window.clearTimeout(insetTimer);
      else
        root.style.setProperty(
          "--safe-bottom",
          getComputedStyle(root).getPropertyValue("--safe-bottom"),
        );
      insetTimer = 0;
    };
    /** The page moved so the field shows; the words of its note too, when there is room. */
    const reveal = (field: Element, height: number) => {
      const page = pageRef.current;
      if (!page) return;
      const bar = field.closest(".sel-bar");
      const edge = topEdge(page);
      const w = bar ? words.current() : null;
      if (bar && w) {
        const need = BAR_GAP + barNeed();
        const above = bar.classList.contains("sel-bar--above");
        const box = {
          top: w.top + shift - (above ? need : 0),
          bottom: w.bottom + shift + (above ? 0 : need),
        };
        move(shiftFor(box, edge, height));
      } else if (page.contains(field)) {
        const r = field.getBoundingClientRect();
        move(shiftFor({ top: r.top + shift - MARGIN, bottom: r.bottom + shift }, edge, height));
      } else return;
      // The bar has its place a moment later. On a phone on its side the bar and its words are
      // taller than the room: then the field alone counts.
      stopChecks();
      checks = CHECKS.map((ms) =>
        window.setTimeout(() => {
          const r = field.getBoundingClientRect();
          const off =
            r.bottom > height ? r.bottom + MARGIN - height : r.top < edge ? r.top - edge : 0;
          if (bar && off) move(Math.max(0, Math.round(shift + off)));
        }, ms),
      );
    };
    const follow = (k: ScreenKeyboard | null) => {
      if (!k?.field) {
        if (held === null) return;
        const short = k !== null && k.full.height < heldHeight;
        const repeat = short ? again : null;
        again = null;
        free();
        insetTimer = window.setTimeout(() => {
          freeInset();
          if (repeat) checks = [window.setTimeout(repeat, LAID_OUT_MS)];
        }, INSET_MS);
        return;
      }
      hold(k);
      if (held === null) return;
      if (!k.up) return lower();
      root.dataset["heldPage"] = "";
      if (k.field !== document.activeElement) return;
      again = null;
      reveal(k.field, k.height);
    };
    jumped.current = (word, repeat) => {
      const k = screenKeyboard();
      if (held === null || !k?.up || !word) return;
      again = repeat;
      reveal(word, k.height);
    };
    follow(screenKeyboard());
    const off = onScreenKeyboard(follow);
    return () => {
      off();
      jumped.current = () => {};
      free();
      freeInset();
    };
  }, [on, pageRef]);
  return useCallback((word, repeat) => jumped.current(word, repeat), []);
}
