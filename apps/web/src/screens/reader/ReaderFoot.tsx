import { useEffect, useMemo, useState } from "react";
import type { SegmentPlan } from "@app/core";
import type { ReadingView } from "../../services/types.js";
import { isWord } from "../readingSession.js";
import { BookScrub } from "./BookScrub.js";

/** Scroll's line: how far through the text the place is, and the minutes of it not read yet. */
const throughLine = (pct: number, minutes: number) => `${pct}% read, ${minutes} min left`;

/** Whether Scroll's text is at its very bottom. A text that fits without scrolling is not. */
function useAtBottom(book: boolean, place: number | undefined) {
  const [atBottom, setAtBottom] = useState(false);
  useEffect(() => {
    if (book) return;
    const read = (el: Element | null) => {
      if (!el?.classList.contains("scroll-flow")) return;
      const scrolls = el.scrollHeight > el.clientHeight;
      setAtBottom(
        scrolls && el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      );
    };
    const onScroll = (e: Event) => read(e.target as Element);
    read(document.querySelector(".scroll-flow"));
    // Scroll events do not bubble: caught on the way down.
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [book, place]);
  return atBottom;
}

/** Under the text: Book's scrub bar and its line, or Scroll's line. */
export function ReaderFoot({
  book,
  data,
  flowPlans,
  flowChar,
  minutes,
  bookAt,
  ticks,
  onJump,
}: {
  book: boolean;
  data: ReadingView;
  flowPlans: readonly SegmentPlan[];
  /** The place in the text (a character), for Scroll's share. */
  flowChar: number | undefined;
  /** The minutes not read yet, or null until they are known. */
  minutes: number | null;
  /** Book: the screen on show and how many there are. */
  bookAt: { screen: number; screens: number };
  /** Book: the screens with a bookmark. */
  ticks: readonly number[];
  onJump: (screen: number) => void;
}) {
  // Book's one line, the only counter there: the screen on show and the minutes left.
  const timeLeft = useMemo(() => {
    if (!book || minutes === null) return null;
    return {
      page: `${bookAt.screen + 1} of ${Math.max(1, bookAt.screens)}`,
      left: `${minutes} min left`,
    };
  }, [book, minutes, bookAt.screen, bookAt.screens]);
  const atBottom = useAtBottom(book, flowChar);
  // Scroll mode's one line: the share of the words before the first word on screen (the place,
  // not what was read), and the minutes left. At the very bottom it says that all is read: a line only,
  // nothing is stored or counted by it.
  const scrollLeft = useMemo(() => {
    if (book || flowChar === undefined || minutes === null) return null;
    if (atBottom) return throughLine(100, 0);
    let words = 0;
    let before = 0;
    for (const p of flowPlans)
      for (const t of p.tokens) {
        if (!isWord(t)) continue;
        words++;
        if ((data.tokens[t.i]?.start ?? 0) < flowChar) before++;
      }
    const pct = words > 0 ? Math.round((before / words) * 100) : 0;
    return throughLine(pct, minutes);
  }, [book, data, flowPlans, flowChar, minutes, atBottom]);
  return book ? (
    <div className="book-chrome">
      {/* One flow: the scrub bar runs over the whole text's screens; one quiet line. */}
      <BookScrub
        pages={bookAt.screens}
        current={bookAt.screen}
        onJump={onJump}
        label={(n) => `Page ${n + 1} of ${Math.max(1, bookAt.screens)}`}
        ticks={ticks}
      />
      {timeLeft ? (
        <p className="book-left" aria-live="polite">
          {/* "2 of 11" on the left, "1 min left" on the right; "Page 2 of 11" while the
                controls show. */}
          <span>
            <span className="book-left-page">Page </span>
            {timeLeft.page}
          </span>{" "}
          <span>{timeLeft.left}</span>
        </p>
      ) : null}
    </div>
  ) : (
    <div className="book-chrome">
      <p className="book-left scroll-left">{scrollLeft}</p>
    </div>
  );
}
