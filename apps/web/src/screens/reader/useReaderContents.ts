import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OutlineEntry, SegmentPlan } from "@app/core";
import { useStableHandler } from "../../useStableHandler.js";
import type { useReadingSession } from "../readingSession.js";
import { bookmarkScreens } from "./annotations/bookPlace.js";
import { headingAt } from "./annotations/places.js";
import { useJump } from "./annotations/useJump.js";
import type { BookHandle } from "./BookPages.js";
import { type FlowAnchor, wordAtChar } from "./flowAnchor.js";
import { useHeldPage } from "./heldPage.js";
import type { ReaderPrefs } from "./readerPrefs.js";
import type { ScrollHandle } from "./ScrollFlow.js";
import { phoneWide } from "./useBars.js";
import type { useReaderBookmarks } from "./useReaderBookmarks.js";

/** Where the headings and the bookmarks are in Book and Scroll, and the jumps from Contents. */
export function useReaderContents({
  flow,
  book,
  complete,
  epoch,
  plan,
  prefs,
  outline,
  bookmarks: { starts, annotations, ribbonAnchor },
  at,
  bookAt,
  charOfToken,
  session,
  pageRef,
  bookRef,
  scrollRef,
  searchKeyRef,
  noteWordsRef,
  focusAfterJumpRef,
  contentsOpen,
  setContentsOpen,
  toggleContents,
}: {
  flow: boolean;
  book: boolean;
  /** The finish screen shows. */
  complete: boolean;
  epoch: number;
  plan: SegmentPlan | undefined;
  prefs: ReaderPrefs;
  outline: readonly OutlineEntry[];
  bookmarks: Pick<ReturnType<typeof useReaderBookmarks>, "starts" | "annotations" | "ribbonAnchor">;
  /** The words on screen, from Book or Scroll. */
  at: FlowAnchor | null;
  bookAt: { screen: number; screens: number };
  charOfToken: (i: number) => number | undefined;
  session: Pick<ReturnType<typeof useReadingSession>, "setJumping">;
  pageRef: RefObject<HTMLDivElement | null>;
  bookRef: RefObject<BookHandle | null>;
  scrollRef: RefObject<ScrollHandle | null>;
  /** The / key: set here. */
  searchKeyRef: RefObject<() => void>;
  /** The words an open note is about (useReaderSelection sets it). */
  noteWordsRef: RefObject<() => DOMRect | null>;
  /** The word to focus once a jump has landed: set here. */
  focusAfterJumpRef: RefObject<number | null>;
  contentsOpen: boolean;
  setContentsOpen: (open: boolean) => void;
  toggleContents: (at?: "row" | "search") => void;
}) {
  const bookLayoutKey = [
    prefs.size,
    prefs.leading,
    prefs.font,
    prefs.margins,
    prefs.spread,
    prefs.justify,
    prefs.english,
  ].join("-");
  /**
   * Book's layout as BookPages set it on the stage (column, gap, screens). A page turn leaves it;
   * a relayout or a resize changes it.
   */
  const [bookLayout, setBookLayout] = useState("");
  const readBookLayout = useStableHandler(() => {
    const stage = pageRef.current?.querySelector<HTMLElement>(".book");
    const v = (name: string) => stage?.style.getPropertyValue(name) ?? "";
    const next = stage
      ? [v("--book-col"), v("--book-gap"), v("--book-vw"), v("--book-per")].join("/")
      : "";
    setBookLayout(next);
  });
  useEffect(() => {
    const stage = book ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    if (!stage) return;
    readBookLayout();
    const mo = new MutationObserver(() => readBookLayout());
    mo.observe(stage, { attributes: true, attributeFilter: ["style"] });
    return () => mo.disconnect();
  }, [book, epoch, plan, readBookLayout, pageRef]);
  // Book: the screen of each bookmark, and of each heading while Contents is open, in one sweep
  // over the words. It is measured when they or the layout change, not on a page turn.
  const placeChars = useMemo(
    () =>
      book
        ? [
            ...annotations.bookmarks.map((a) => a.start),
            ...(contentsOpen ? outline.map((h) => h.char) : []),
          ]
        : [],
    [book, annotations.bookmarks, contentsOpen, outline],
  );
  const [placed, setPlaced] = useState<{ chars: number[]; screens: number[]; marks: number }>({
    chars: [],
    screens: [],
    marks: 0,
  });
  useLayoutEffect(() => {
    const stage =
      placeChars.length > 0 ? pageRef.current?.querySelector<HTMLElement>(".book") : null;
    const screens = stage
      ? bookmarkScreens(stage, placeChars, starts, charOfToken, bookAt.screens)
      : [];
    setPlaced((was) =>
      was.chars.join() === placeChars.join() && was.screens.join() === screens.join()
        ? was
        : { chars: placeChars, screens, marks: annotations.bookmarks.length },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the bookmarks come in placeChars
  }, [placeChars, starts, charOfToken, bookAt.screens, bookLayout, bookLayoutKey]);
  /** Book: a tick on the scrub bar for each screen with a bookmark. */
  const ticks = useMemo(
    () => [...new Set(placed.screens.slice(0, placed.marks))].sort((a, b) => a - b),
    [placed],
  );
  /** Book: the page (from 1) of each heading and bookmark in Contents. */
  const contentsPages = useMemo(
    () => new Map(placed.screens.map((screen, k) => [placed.chars[k]!, screen + 1])),
    [placed],
  );
  // Scroll: a mark in the margin beside each bookmarked paragraph.
  const bookmarkMarks = useMemo(
    () => annotations.bookmarks.map((a) => ({ char: a.start, annId: a.annId, quote: a.quote })),
    [annotations.bookmarks],
  );
  const removeMark = (annId: string) =>
    annotations.remove(
      annotations.bookmarks.filter((a) => a.annId === annId),
      "You removed the bookmark.",
    );
  useEffect(() => {
    searchKeyRef.current = () => {
      if (!contentsOpen) return toggleContents("search");
      document.querySelector<HTMLElement>("#reader-contents .contents-search input")?.focus();
    };
  });
  /**
   * Book: the place a jump from Contents went to, and the word the book keeps on the screen since
   * then (its character, null until the book reports it). Until a page is turned, the reader is at
   * the place jumped to, not at the screen's first word, also when the pages are cut again.
   */
  const [jumpedTo, setJumpedTo] = useState<{ char: number; at: number | null } | null>(null);
  /** The heading the reader is under: Book from the screen's first word, Scroll from the top. */
  const placeChar =
    book && jumpedTo && jumpedTo.at === at?.char
      ? jumpedTo.char
      : book && at?.first != null
        ? charOfToken(at.first)
        : ribbonAnchor?.char;
  const currentHeading = placeChar === undefined ? null : headingAt(outline, placeChar);
  /** Book: the last jump's target was on the screen on show. */
  const jumpHere = useRef(false);
  const jump = useJump(book ? "book" : "scroll", bookRef, scrollRef, pageRef, {
    charOf: charOfToken,
    screens: bookAt.screens,
    screen: bookAt.screen,
    paragraphs: starts,
    onHere: () => {
      jumpHere.current = true;
    },
  });
  // A field in use holds the page's height: the keyboard does not lay the text out again.
  const heldJump = useHeldPage(flow && !complete, pageRef, () => noteWordsRef.current());
  /** `to.word`: a highlight's word, not a heading's or a bookmark's paragraph (useJump). */
  const jumpFromContents = (char: number, to?: { word?: boolean }) => {
    const phone = phoneWide();
    // On a phone the sheet goes, so the text shows.
    if (phone) setContentsOpen(false);
    // Only pages the learner sees count: the pages a jump skips are not recorded as read.
    session.setJumping(true);
    // Set first: the book may report the screen it lands on during the jump.
    setJumpedTo(book ? { char, at: null } : null);
    jumpHere.current = false;
    focusAfterJumpRef.current = null;
    const moved = jump(char, to);
    const text = pageRef.current?.querySelector<HTMLElement>(".book-flow, .scroll-flow");
    heldJump(text ? wordAtChar(text, char, charOfToken) : null, () => jumpFromContents(char, to));
    if (moved) {
      if (phone) focusAfterJumpRef.current = char;
      return;
    }
    session.setJumping(false);
    // Already on show: the reader is at it. Refused during a turn: not yet.
    setJumpedTo(book && at && jumpHere.current ? { char, at: at.char } : null);
  };
  return {
    bookLayoutKey,
    bookLayout,
    ticks,
    contentsPages,
    bookmarkMarks,
    removeMark,
    jumpedTo,
    setJumpedTo,
    currentHeading,
    jumpFromContents,
  };
}

/** The focus after a jump, once the text has landed. Called after the search has its marks. */
export function useFocusAfterJump({
  focusAfterJumpRef,
  at,
  book,
  contents: { jumpedTo },
  charOfToken,
  bare,
  pageRef,
}: {
  focusAfterJumpRef: RefObject<number | null>;
  at: FlowAnchor | null;
  book: boolean;
  contents: Pick<ReturnType<typeof useReaderContents>, "jumpedTo">;
  charOfToken: (i: number) => number | undefined;
  /** The bars are down. */
  bare: boolean;
  pageRef: RefObject<HTMLDivElement | null>;
}) {
  useEffect(() => {
    const char = focusAfterJumpRef.current;
    if (char === null || !at || (book && jumpedTo?.at == null)) return;
    focusAfterJumpRef.current = null;
    // The bars stayed up: the Contents button has the focus (returnFocus).
    if (!bare) return;
    const flow = pageRef.current?.querySelector<HTMLElement>(".book-flow, .scroll-flow");
    let word = flow ? wordAtChar(flow, char, charOfToken) : null;
    // A Book jump to a paragraph can land on the page it runs on to: the screen's first word.
    if (book && word && at.first != null && Number(word.dataset["i"]) < at.first)
      word = flow?.querySelector<HTMLElement>(`[data-i="${at.first}"]`) ?? word;
    word?.focus({ preventScroll: true });
  }, [at, book, jumpedTo, charOfToken, bare, focusAfterJumpRef, pageRef]);
}
