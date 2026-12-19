/**
 * The jump from Contents: Book goes to the screen, Scroll puts the word at the top. Then the
 * section flashes once, not under reduced motion.
 */
import type { RefObject } from "react";
import { useStableHandler } from "../../../useStableHandler.js";
import type { BookHandle } from "../BookPages.js";
import { reducedMotion, wordAtChar } from "../flowAnchor.js";
import type { ScrollHandle } from "../ScrollFlow.js";
import { bookmarkScreens, screenOfChar } from "./bookPlace.js";

const FLASH = "reader-flash";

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
    /** The paragraphs' starts. */
    paragraphs: readonly number[];
  },
): (char: number) => void {
  return useStableHandler((char: number) => {
    const page = stageRef.current;
    if (mode === "book") {
      const stage = page?.querySelector<HTMLElement>(".book");
      if (!stage) return;
      const { charOf, screens, paragraphs } = measure;
      // A paragraph goes to its bookmark page, the page its row and its tick show.
      const screen = paragraphs.includes(char)
        ? bookmarkScreens(stage, [char], paragraphs, charOf, screens)[0]
        : screenOfChar(stage, char, charOf, screens);
      if (screen == null) return;
      bookRef.current?.go(screen);
    } else {
      scrollRef.current?.goTo(char);
    }
    if (page) flash(page, char, measure.charOf);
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
