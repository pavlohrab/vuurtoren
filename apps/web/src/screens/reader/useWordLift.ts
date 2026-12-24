import { type RefObject, useEffect } from "react";
import { liftAboveSheet } from "../../shell/revealAboveSheet.js";

/** Lifts the text while a word's sheet is open, so the word stays above it. */
export function useWordLift({
  flow,
  book,
  selected,
  inspectorOpen,
  setLift,
  liftRestRef,
}: {
  flow: boolean;
  book: boolean;
  selected: number | null;
  inspectorOpen: boolean;
  setLift: (px: number) => void;
  /** Scroll, at the end of the text: the lift that could not become scroll. */
  liftRestRef: RefObject<number>;
}) {
  // The lift Scroll kept at the end of the text does not carry over to Book.
  useEffect(() => {
    liftRestRef.current = 0;
  }, [book, liftRestRef]);
  // While a word's sheet is open, lift the text so the word stays above its peek, which has one
  // height for every word. Pulling the card up or down leaves the text where it is.
  // Scroll lifts too: scrolling would move the place.
  useEffect(() => {
    if (!flow || selected === null || !inspectorOpen) {
      liftRestRef.current = 0;
      return;
    }
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const word = document.querySelector(
          `.book-flow .k-tok[data-i="${selected}"], .scroll-flow .k-tok[data-i="${selected}"]`,
        );
        const px = liftAboveSheet(word, document.querySelector(".book, .scroll-flow"));
        if (px !== null) setLift(Math.max(px, liftRestRef.current));
      });
    };
    run();
    // A phone that is turned has another peek, and its lines break in other places first.
    let later = 0;
    const turned = () => {
      window.clearTimeout(later);
      later = window.setTimeout(run, 200);
    };
    window.addEventListener("resize", turned);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      window.removeEventListener("resize", turned);
    };
  }, [flow, selected, inspectorOpen, setLift, liftRestRef]);
}
