import { type RefObject, useEffect } from "react";
import { liftAboveSheet, liftIntoRoom } from "../../shell/revealAboveSheet.js";
import { phoneWide } from "./useBars.js";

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
  // While a word's sheet is open, lift the text so the word stays above its peek. Pulling
  // the card up or down leaves the text where it is. Scroll lifts too: scrolling would move the place.
  useEffect(() => {
    if (!flow || selected === null || !inspectorOpen) {
      liftRestRef.current = 0;
      return;
    }
    let frame = 0;
    // A card with a rule under its sentence has a taller peek, once its word is here.
    let taller: ResizeObserver | null = null;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const word = document.querySelector(
          `.book-flow .k-tok[data-i="${selected}"], .scroll-flow .k-tok[data-i="${selected}"]`,
        );
        const px = liftAboveSheet(word, document.querySelector(".book, .scroll-flow"));
        if (px !== null) setLift(Math.max(px, liftRestRef.current));
        // The sheet of a first tap is on the page by now.
        const sheet = document.querySelector('.k-sheet[data-state="open"]');
        if (sheet && !taller && typeof ResizeObserver === "function") {
          taller = new ResizeObserver(run);
          taller.observe(sheet);
        }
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
    // On a computer the text gets narrower beside the card. Scroll keeps its first word then, and
    // the frame after that has the lines as they stay.
    const room = book || phoneWide() ? null : document.querySelector(".scroll-flow");
    let narrower = 0;
    const lines = () => {
      cancelAnimationFrame(narrower);
      narrower = requestAnimationFrame(() => {
        narrower = requestAnimationFrame(() => {
          const word = room?.querySelector(`.k-tok[data-i="${selected}"]`) ?? null;
          setLift(Math.max(liftIntoRoom(word, room), liftRestRef.current));
        });
      });
    };
    const ro = room && typeof ResizeObserver === "function" ? new ResizeObserver(lines) : null;
    if (room) ro?.observe(room);
    return () => {
      ro?.disconnect();
      taller?.disconnect();
      cancelAnimationFrame(narrower);
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      window.removeEventListener("resize", turned);
    };
  }, [flow, book, selected, inspectorOpen, setLift, liftRestRef]);
}
