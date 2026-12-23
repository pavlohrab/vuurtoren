/**
 * Below 900px the inspector is a bottom sheet. After selecting a word, scroll the content so
 * the word sits above the sheet instead of under it. Runs after the sheet has laid out.
 * A book page can't scroll: `liftAboveSheet` says how far to lift the text instead, and the
 * page stays on its screen.
 */
import { scrollBehavior } from "@app/ui";
import { useSyncExternalStore } from "react";

/** The phone check: below this the layout is the phone's (the CSS breakpoint). */
const PHONE_QUERY = "(max-width: 899px)";

/** True on a phone-sized window, following the window. */
export function usePhoneWindow(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const q = window.matchMedia(PHONE_QUERY);
      q.addEventListener?.("change", changed);
      return () => q.removeEventListener?.("change", changed);
    },
    isSheet,
    () => false,
  );
}

/** The share of the screen the sheet shows at its peek before it has been measured. */
const SHEET_PEEK = 0.3;
/** The new word card's peek, at most half the screen. */
const CARD_PEEK = 401;
const MARGIN = 24;

/** The peek's height: measured into `--sheet-peek` (useBottomSheet.ts), else a guess. */
function peekHeight(sheet: HTMLElement): number {
  const measured = parseFloat(sheet.style.getPropertyValue("--sheet-peek"));
  return Number.isFinite(measured) ? measured : window.innerHeight * SHEET_PEEK;
}

const isSheet = () =>
  typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;

/**
 * Where the top of the sheet's peek comes to rest (the sheet may still be sliding), or null
 * without a sheet. The peek is what the text keeps clear of. Pulled up to full, the card covers
 * the text, and the text stays where it is.
 */
function sheetTop(): number | null {
  // The new word card is a sheet of its own, and its peek has one height (WordCardSheet.tsx).
  if (document.querySelector('.k-sheet[data-live="page"][data-state="open"]'))
    return window.innerHeight - Math.min(CARD_PEEK, window.innerHeight / 2);
  const sheet = document.querySelector<HTMLElement>(".inspector-panel");
  if (!sheet) return null;
  // Its bottom edge is fixed (useBottomSheet.ts).
  const bottom = sheet.getBoundingClientRect().bottom;
  const slide = new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42;
  return bottom - slide - Math.min(sheet.offsetHeight, peekHeight(sheet));
}

export function revealAboveSheet(target: Element | null): void {
  if (!target || !isSheet()) return;
  requestAnimationFrame(() => {
    const content = document.getElementById("content");
    const top = sheetTop();
    if (top === null || !content) return;
    const r = target.getBoundingClientRect();
    if (r.bottom > top - MARGIN) {
      content.scrollBy({ top: r.bottom - top + MARGIN * 2, behavior: scrollBehavior() });
    } else if (r.top < content.getBoundingClientRect().top + MARGIN) {
      content.scrollBy({ top: r.top - content.getBoundingClientRect().top - MARGIN * 2 });
    }
  });
}

/** How far (px) `el` is lifted at this moment; it may be moving. */
export function liftedBy(el: Element | null): number {
  const transform = el ? getComputedStyle(el).transform : "";
  return !transform || transform === "none" ? 0 : -new DOMMatrixReadOnly(transform).m42;
}

/**
 * Book and Scroll: how far (px) to lift the text so `target` shows above the sheet's peek (call it
 * again as the peek grows). Never so far that the word goes under the top of `room` (the page's
 * own box). 0 when it is clear; null without a sheet.
 */
export function liftAboveSheet(target: Element | null, room: Element | null): number | null {
  if (!target || !room || !isSheet()) return null;
  const top = sheetTop();
  if (top === null) return null;
  // The lift the text has at this moment (it may be moving), so the word's own place is known.
  const current = liftedBy(target.closest(".book-vp, .scroll-lift"));
  const r = target.getBoundingClientRect();
  const bottom = r.bottom + current;
  if (bottom <= top - MARGIN) return 0;
  // At most up to the top of the book's area: a low word on a short phone needs every pixel
  // once the card has Word details too.
  const most = Math.max(0, r.top + current - room.getBoundingClientRect().top);
  return Math.round(Math.min(most, bottom - top + MARGIN));
}
