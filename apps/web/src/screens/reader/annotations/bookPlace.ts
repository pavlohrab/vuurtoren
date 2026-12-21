/**
 * Book's screens measured from outside BookPages: the screen that holds a character, for the
 * scrub bar's ticks, jumps and the pages in Contents. It reads the layout BookPages set on the
 * stage and measures as BookPages does, so the two agree.
 */
import { itemAtChar, screenAt } from "../bookMath.js";
import { WORD, wordAtChar, wordStart } from "../flowAnchor.js";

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

/**
 * The screen (from 0) that holds the word at each of `chars`, in one sweep over the words: what
 * `screenOfChar` gives for each, so a search result's page is the page its jump goes to. Empty
 * before the layout.
 */
export function charScreens(
  stage: HTMLElement,
  chars: readonly number[],
  charOf: (i: number) => number | undefined,
  screens: number,
): number[] {
  if (chars.length === 0) return [];
  const flow = stage.querySelector<HTMLElement>(":scope > .book-inner .book-flow");
  const px = (name: string) => parseFloat(stage.style.getPropertyValue(name));
  const step = px("--book-per") * (px("--book-col") + px("--book-gap"));
  if (!flow || !(step > 0)) return [];
  const words = flow.querySelectorAll<HTMLElement>(WORD);
  if (words.length === 0) return [];
  const starts = Array.from(words, (el) => charOf(Number(el.dataset["i"])) ?? 0);
  const left = flow.getBoundingClientRect().left;
  return chars.map((c) =>
    screenAt(wordStart(words[itemAtChar(starts, c)]!).left - left, step, screens),
  );
}

/**
 * The screen (from 0) of each bookmarked paragraph (its start in `chars`), in the order asked:
 * the first screen that opens in that paragraph, which is the page the reader marked; when no
 * screen opens in it, the screen that holds its start. The scrub bar's ticks and the pages in
 * Contents both come from here, so a row's page is its tick's page. Empty before the layout.
 */
export function bookmarkScreens(
  stage: HTMLElement,
  chars: readonly number[],
  paragraphs: readonly number[],
  charOf: (i: number) => number | undefined,
  screens: number,
): number[] {
  if (chars.length === 0) return [];
  const flow = stage.querySelector<HTMLElement>(":scope > .book-inner .book-flow");
  const px = (name: string) => parseFloat(stage.style.getPropertyValue(name));
  const step = px("--book-per") * (px("--book-col") + px("--book-gap"));
  if (!flow || !(step > 0)) return [];
  const words = flow.querySelectorAll<HTMLElement>(WORD);
  if (words.length === 0) return [];
  const starts = Array.from(words, (el) => charOf(Number(el.dataset["i"])) ?? 0);
  const left = flow.getBoundingClientRect().left;
  const screenOf = (k: number) => screenAt(wordStart(words[k]!).left - left, step, screens);
  return chars.map((c) => {
    const first = itemAtChar(starts, c);
    const held = screenOf(first);
    // The paragraph heads the screen that holds its start, or else the next screen opens in it
    // when the paragraph runs on past that screen.
    if (first === 0 || screenOf(first - 1) !== held) return held;
    const end = paragraphs.find((p) => p > c) ?? Infinity;
    const next = itemAtChar(starts, end);
    const last = starts[next]! >= end ? next - 1 : next;
    return screenOf(last) > held ? held + 1 : held;
  });
}

/** The scrub bar's ticks: the bookmarks' screens (`bookmarkScreens`), in order, once each. */
export function bookTicks(
  stage: HTMLElement,
  chars: readonly number[],
  paragraphs: readonly number[],
  charOf: (i: number) => number | undefined,
  screens: number,
): number[] {
  const at = bookmarkScreens(stage, chars, paragraphs, charOf, screens);
  return [...new Set(at)].sort((a, b) => a - b);
}
