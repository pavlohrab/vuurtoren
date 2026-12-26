import { type RefObject, useEffect, useRef } from "react";
import { useStableHandler } from "../../useStableHandler.js";
import { screenOfChar } from "./annotations/bookPlace.js";
import type { BookHandle } from "./BookPages.js";
import type { FlowAnchor } from "./flowAnchor.js";
import { phoneWide } from "./useBars.js";

/**
 * Book on a computer: the word card takes a part of the text's width, so the pages are cut again
 * as it opens and closes. The book keeps its first word, and the tapped word can then be on another
 * page. This shows the word's page. The reader did not move, so the place stays what it was.
 */
export function useWordOnPage({
  book,
  selected,
  cardOpen,
  contentsOpen,
  at,
  screen,
  bookRef,
  pageRef,
  charOf,
}: {
  book: boolean;
  selected: number | null;
  cardOpen: boolean;
  contentsOpen: boolean;
  at: FlowAnchor | null;
  /** Book's screen on show, and how many there are. */
  screen: { screen: number; screens: number };
  bookRef: RefObject<BookHandle | null>;
  pageRef: RefObject<HTMLElement | null>;
  charOf: (i: number) => number | undefined;
}) {
  /** The tapped word, and the book's word when it was tapped. A turn since then ends it. */
  const tapped = useRef<{ i: number; at: number } | null>(null);
  /** The book's word after a move made here. */
  const landed = useRef<number | null>(null);
  const moving = useRef(false);

  useEffect(() => {
    if (selected !== null) tapped.current = at ? { i: selected, at: at.char } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- where the book was at the tap
  }, [selected]);

  const show = useStableHandler(() => {
    const word = tapped.current;
    const stage = pageRef.current?.querySelector<HTMLElement>(".book");
    const char = word ? charOf(word.i) : undefined;
    if (!book || phoneWide() || !word || !stage || char === undefined) return;
    if (at?.char !== word.at) return;
    const to = screenOfChar(stage, char, charOf, screen.screens);
    if (to === null || to === screen.screen) return;
    moving.current = true;
    bookRef.current?.go(to);
    moving.current = false;
    if (landed.current !== null) word.at = landed.current;
  });

  const was = useRef({ cardOpen, contentsOpen });
  useEffect(() => {
    const card = was.current.cardOpen !== cardOpen;
    if (!card && was.current.contentsOpen === contentsOpen) return;
    was.current = { cardOpen, contentsOpen };
    // Contents keeps the book's first word, unless the book already went to the tapped word's page.
    if (!card && landed.current === null) return;
    // The book cuts its pages in the frame after its width changed. The next one has them.
    let left = 3;
    let frame = requestAnimationFrame(function next() {
      if (--left > 0) frame = requestAnimationFrame(next);
      else show();
    });
    return () => cancelAnimationFrame(frame);
  }, [cardOpen, contentsOpen, show]);

  /** The book reports a screen: true when it is the one a move made here went to. */
  return (anchor: FlowAnchor | null): boolean => {
    if (moving.current) landed.current = anchor?.char ?? null;
    else if (anchor?.char !== landed.current) landed.current = null;
    return anchor !== null && landed.current === anchor.char;
  };
}
