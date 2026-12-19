/**
 * Book's screens measured from outside BookPages: the screen that holds a character, for the
 * scrub bar's ticks, jumps and the pages in Contents. It reads the layout BookPages set on the
 * stage and measures as BookPages does, so the two agree.
 */
import { screenAt } from "../bookMath.js";
import { wordAtChar, wordStart } from "../flowAnchor.js";

/**
 * The screen (from 0) that holds the word at `char`, on the `.book` stage. Null when there is no
 * word or no layout yet.
 */
export function screenOfChar(
  stage: HTMLElement,
  char: number,
  charOf: (i: number) => number | undefined,
  screens: number,
): number | null {
  const flow = stage.querySelector<HTMLElement>(":scope > .book-inner .book-flow");
  const px = (name: string) => parseFloat(stage.style.getPropertyValue(name));
  const step = px("--book-per") * (px("--book-col") + px("--book-gap"));
  if (!flow || !(step > 0)) return null;
  const el = wordAtChar(flow, char, charOf);
  if (!el) return null;
  const x = wordStart(el).left - flow.getBoundingClientRect().left;
  return screenAt(x, step, screens);
}

/** The scrub bar's ticks: each screen (from 0) that holds one of `chars`, in order, once. */
export function bookTicks(
  stage: HTMLElement,
  chars: readonly number[],
  charOf: (i: number) => number | undefined,
  screens: number,
): number[] {
  const at = new Set<number>();
  for (const c of chars) {
    const s = screenOfChar(stage, c, charOf, screens);
    if (s !== null) at.add(s);
  }
  return [...at].sort((a, b) => a - b);
}
