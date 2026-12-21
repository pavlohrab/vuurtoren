/**
 * What Book and Scroll share about the words of the text on the page: where a word is, the word
 * to open on, the first and the last word on screen, and the hidden page (segment) that holds a
 * character offset.
 */
import { itemAtChar } from "./bookMath.js";

/** The words of the text, in reading order. A blank still open is not one of them. */
export const WORD = ".k-tok[data-i]";

/** The words and the blanks still open, in reading order. */
export const WORD_OR_BLANK = `${WORD}, .k-cloze[data-blank]`;

/** The token index of a word or an open blank. */
export const indexOf = (el: HTMLElement): number => Number(el.dataset["i"] ?? el.dataset["blank"]);

/** Taps on these are the element's own (a word, a blank, a link, the practice card). */
const OWN_TAP =
  ".k-tok, [data-tok], a, button, input, textarea, select, label, [role=button], [role=slider], .k-gmark, .page-end, .k-popover, [contenteditable=true], [data-sel-handle]";

/** The tap belongs to what was tapped, or it ended a selection of text. */
export const isOwnTap = (target: Element): boolean =>
  !!target.closest(OWN_TAP) || !!window.getSelection()?.toString();

/** Movement is off in the system settings (or the browser can't say). */
export const reducedMotion = (): boolean =>
  typeof window.matchMedia !== "function" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What is on screen: both page modes report it in this shape. */
export interface FlowAnchor {
  /** Token index of the first word or open blank on screen. Null when none could be measured. */
  first: number | null;
  /**
   * Token index of the reader's word: the first word on screen, or, in Book, the one the screen
   * was opened or kept on.
   */
  i: number;
  /** Its character offset in the text. */
  char: number;
  /** Token index of the last word or open blank on screen, or null. */
  last: number | null;
}

/**
 * The box of the word's first line. A word is where it starts: broken by a hyphen over two lines,
 * columns or screens, it belongs to the first one.
 */
export function wordStart(el: Element): DOMRect {
  // A browser can leave an empty box at the end of the line before the word.
  for (const line of el.getClientRects()) if (line.width > 0) return line;
  return el.getBoundingClientRect();
}

/** The box of the word's last line. That line stays when the word is no longer broken. */
export function wordEnd(el: Element): DOMRect {
  return [...el.getClientRects()].at(-1) ?? el.getBoundingClientRect();
}

/** The word a text opens on: the first one at or after `char`, or the last one when none is. */
export function wordAtChar(
  root: HTMLElement,
  char: number,
  charOf: (i: number) => number | undefined,
): HTMLElement | null {
  const words = root.querySelectorAll<HTMLElement>(WORD);
  const starts = Array.from(words, (el) => charOf(Number(el.dataset["i"])) ?? 0);
  return words[itemAtChar(starts, char)] ?? null;
}

/**
 * The words and open blanks whose first line is at least partly between viewTop and viewBottom.
 * Null when no word is there. It walks the words in order, so ask once per settle, not per frame.
 */
export function firstVisibleWord(
  root: HTMLElement,
  viewTop: number,
  viewBottom: number,
  /** The character offset of word `i`. Words in the DOM carry only their index. */
  charOf: (i: number) => number | undefined,
): FlowAnchor | null {
  let word = -1;
  let first = -1;
  let last = -1;
  for (const el of root.querySelectorAll<HTMLElement>(WORD_OR_BLANK)) {
    const r = el.getBoundingClientRect();
    // Words run top to bottom, so once one starts below the view, none after it is visible.
    if (r.top >= viewBottom) break;
    if (r.bottom <= viewTop || wordStart(el).bottom <= viewTop) continue;
    last = indexOf(el);
    if (first < 0) first = last;
    if (word < 0 && el.matches(WORD)) word = last;
  }
  return word < 0 ? null : { first, i: word, char: charOf(word) ?? 0, last };
}

/** The page that holds character `char`, or -1 when none does. */
export function segmentAtChar(
  plans: readonly { segment: { charStart: number; charEnd: number } }[],
  char: number,
): number {
  return plans.findIndex((p) => char >= p.segment.charStart && char < p.segment.charEnd);
}
