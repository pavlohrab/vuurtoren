/**
 * The jump from Contents: Book goes to the screen, Scroll puts the word at the top. Then the
 * section flashes once, not under reduced motion. A heading or a bookmark goes to its paragraph's
 * bookmark page; a word (a highlight, a search result) to the screen that holds it. In Scroll a
 * word goes 30% down the view, as the mock has it, and a heading or a bookmark to the top.
 */
import type { RefObject } from "react";
import { useStableHandler } from "../../../useStableHandler.js";
import type { BookHandle } from "../BookPages.js";
import { reducedMotion, wordAtChar } from "../flowAnchor.js";
import type { ScrollHandle } from "../ScrollFlow.js";
import { bookmarkScreens, screenOfChar } from "./bookPlace.js";

const FLASH = "reader-flash";
/** Scroll: how far down the view a word jumped to sits. */
const WORD_DOWN = 0.3;

export function useJump(
  mode: "book" | "scroll",
  bookRef: RefObject<BookHandle | null>,
  scrollRef: RefObject<ScrollHandle | null>,
  /** The reader page, which holds the book or the scroller. */
  stageRef: RefObject<HTMLElement | null>,
  measure: {
    charOf: (i: number) => number | undefined;
    /** Book's screens. */
    screens: number;
    /** Book's screen on show. */
    screen: number;
    /** The paragraphs' starts. */
    paragraphs: readonly number[];
    /** Book: the target is on the screen on show (not a jump the book refused). */
    onHere?: () => void;
  },
): (char: number, to?: { word?: boolean }) => boolean {
  /** Jump to `char`; false when the text was there already and nothing moved. */
  return useStableHandler((char: number, to?: { word?: boolean }): boolean => {
    const page = stageRef.current;
    let moved: boolean;
    if (mode === "book") {
      const stage = page?.querySelector<HTMLElement>(".book");
      if (!stage) return false;
      const { charOf, screens, screen: shown, paragraphs } = measure;
      // A paragraph goes to its bookmark page, the page its row and its tick show.
      const screen =
        !to?.word && paragraphs.includes(char)
          ? bookmarkScreens(stage, [char], paragraphs, charOf, screens)[0]
          : screenOfChar(stage, char, charOf, screens);
      if (screen == null) return false;
      if (screen === shown) measure.onHere?.();
      // The book does not take it during a turn.
      moved = screen !== shown && (bookRef.current?.go(screen) ?? false);
    } else {
      const flow = scrollRef.current;
      moved = (to?.word ? flow?.goTo(char, { down: WORD_DOWN }) : flow?.goTo(char)) ?? false;
    }
    if (page) flash(page, char, measure.charOf);
    return moved;
  });
}

/** The section at `char` flashes once (`--dur-fill`). */
function flash(page: HTMLElement, char: number, charOf: (i: number) => number | undefined) {
  if (reducedMotion()) return;
  const flow =
    page.querySelector<HTMLElement>(".book > .book-inner .book-flow") ??
    page.querySelector<HTMLElement>(".scroll-flow") ??
    page;
  const word = wordAtChar(flow, char, charOf);
  const el = word?.closest<HTMLElement>("p") ?? word;
  if (!el) return;
  el.classList.remove(FLASH);
  // Laid out once without it, so a second jump to the same place flashes again.
  void el.offsetWidth;
  el.classList.add(FLASH);
  el.addEventListener("animationend", () => el.classList.remove(FLASH), { once: true });
}
