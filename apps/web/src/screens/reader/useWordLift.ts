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
  // While a word's sheet is open, lift the text so the word stays above its peek, as the sheet
  // slides up and fills with the entry. Pulling the card up or down leaves the text where it is.
  // Scroll lifts too: scrolling would move the place.
  useEffect(() => {
    if (!flow || selected === null || !inspectorOpen) {
      liftRestRef.current = 0;
      return;
    }
    const sheet = document.querySelector<HTMLElement>(".inspector-panel");
    if (!sheet) return;
    let frame = 0;
    const run = () => {
      // A drag writes the sheet's style on every move, and the peek stays where it is.
      if (sheet.dataset["dragging"] !== undefined) return;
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
    // Measured while the sheet still slides up, the word can look clear of it: measure again
    // as the slide goes on, in case it ends before this listens.
    const later = [window.setTimeout(run, 200), window.setTimeout(run, 450)];
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(run) : null;
    ro?.observe(sheet);
    // The sheet's box keeps its size when the entry arrives. Only the peek's height in its style
    // says where the peek comes to rest now.
    const grown = new MutationObserver(run);
    grown.observe(sheet, { attributeFilter: ["style"] });
    sheet.addEventListener("transitionend", run);
    return () => {
      cancelAnimationFrame(frame);
      later.forEach((t) => window.clearTimeout(t));
      ro?.disconnect();
      grown.disconnect();
      sheet.removeEventListener("transitionend", run);
    };
  }, [flow, selected, inspectorOpen, setLift, liftRestRef]);
}
