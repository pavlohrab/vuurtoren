import { WORD, wordStart } from "./flowAnchor.js";

const VIEW = ".book > .book-inner .book-vp, .scroll-flow";

/** The word is on the book's pages on show, or in Scroll's part on show. */
function onShow(word: Element, view: Element): boolean {
  const box = view.getBoundingClientRect();
  // Not laid out: nothing is on another page.
  if (box.width === 0) return true;
  const at = wordStart(word);
  return view.matches(".scroll-flow")
    ? at.bottom > box.top && at.top < box.bottom
    : at.left >= box.left - 1 && at.left < box.right;
}

/** A page is turning: the pages on show are not yet the ones the reader goes to. */
function turning(view: Element): boolean {
  const flow = view.querySelector(".book-flow");
  return !!flow && (!!view.closest(".book")?.querySelector(".book-leaf") || moves(flow));
}
const moves = (el: Element) => (el.getAnimations?.() ?? []).length > 0;

/**
 * The focus on the text itself, so ← → turn its pages or scroll it. No ring: the whole page is not
 * a control. Set from outside, as the book stays as it is.
 */
export function focusText(text: HTMLElement): void {
  if (text.matches(".book")) {
    text.tabIndex = -1;
    text.style.outline = "none";
  }
  text.focus({ preventScroll: true });
}

/**
 * The focus as a word's card closes: the word, or the text when the reader went on to another
 * page. The focus on a word that is not on show would turn the book back to it, and in Scroll the
 * next key would.
 */
export function focusTappedWord(i: number): void {
  const word = document.querySelector<HTMLElement>(`.k-reader [data-i="${i}"]`);
  const view = word?.closest(VIEW);
  if (word && view && (turning(view) || !onShow(word, view)))
    focusText(view.closest<HTMLElement>(".book, .scroll-flow")!);
  else word?.focus({ preventScroll: true });
}

/**
 * Tab with the focus on the text itself: the first word on show. The browser would go to the one
 * word Tab stops at, which can be on another page. While a page turns the focus stays on the text:
 * on a word of the page before, it would take the turn back. False when the text has not the focus.
 */
export function focusFirstWord(from: Element | null): boolean {
  if (!from?.matches(".book, .scroll-flow")) return false;
  const view = from.matches(".book") ? from.querySelector(VIEW) : from;
  if (view && turning(view)) return true;
  const words = view?.querySelectorAll<HTMLElement>(`${WORD}[data-tok]`) ?? [];
  const first = [...words].find((w) => onShow(w, view!));
  first?.focus({ preventScroll: true });
  return !!first;
}
