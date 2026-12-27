import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SegmentPlan } from "@app/core";
import type { ReadingView } from "../../services/types.js";
import { isWord } from "../readingSession.js";
import { BookScrub } from "./BookScrub.js";

/** Show grammar's topic, while the bars and its chip with ‹ › are away. */
export interface FootTopic {
  title: string;
  /** Its places on screen. */
  count: number;
  /** Brings the bars and the chip back. */
  onShow: () => void;
}

/**
 * A name that does not fit is cut here, with its ellipsis. The browser's own ellipsis leaves a gap
 * of up to a letter after it, before the number.
 */
function useCutName(name: RefObject<HTMLElement | null>, title: string) {
  useLayoutEffect(() => {
    const el = name.current;
    const line = el?.closest(".book-left");
    const text = el?.firstChild;
    if (!el || !line || !text || typeof ResizeObserver === "undefined") return;
    const all = document.createRange();
    all.selectNodeContents(el);
    const wide = () => all.getBoundingClientRect().width;
    const fit = () => {
      text.nodeValue = title;
      const room = el.getBoundingClientRect().width;
      for (let k = title.length - 1; k > 0 && wide() > room + 0.1; k--)
        text.nodeValue = `${title.slice(0, k).trimEnd()}…`;
    };
    // The line, and what stands in it beside the name: it is called once at the start.
    const seen = new ResizeObserver(fit);
    seen.observe(line);
    for (const fact of line.querySelectorAll(":scope > span, .foot-topic-count"))
      seen.observe(fact);
    return () => seen.disconnect();
  }, [name, title]);
}

/**
 * The name lies beside Book's page, so a finger on it is passed on to the page: a swipe there
 * turns the page as one next to it does (BookPages.tsx). That swipe is no press.
 */
function useSwipeThrough() {
  const from = useRef<number | null>(null);
  const swiped = useRef(false);
  const pass = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse") return;
    const page = e.currentTarget.closest(".reader-page")?.querySelector(".book");
    if (!page) return;
    if (e.type === "pointerdown") {
      from.current = e.clientX;
      swiped.current = false;
    } else if (from.current !== null && Math.abs(e.clientX - from.current) >= 10)
      swiped.current = true;
    const { pointerId, pointerType, isPrimary, button, buttons, clientX, clientY } = e;
    page.dispatchEvent(
      new PointerEvent(e.type, {
        pointerId,
        pointerType,
        isPrimary,
        button,
        buttons,
        clientX,
        clientY,
      }),
    );
  };
  return {
    /** Whether this click ends a swipe. The keyboard's never does. */
    endsSwipe: (click: ReactMouseEvent) => {
      const was = swiped.current && click.detail !== 0;
      swiped.current = false;
      return was;
    },
    fingers: {
      onPointerDown: pass,
      onPointerMove: pass,
      onPointerUp: pass,
      onPointerCancel: pass,
    },
  };
}

/** The topic in the middle of the line, after a small sample of its mark in the text. */
function TopicName({ title, count, onShow }: FootTopic) {
  const n = count === 0 ? "none" : `${count}`;
  const name = useRef<HTMLSpanElement>(null);
  useCutName(name, title);
  const { endsSwipe, fingers } = useSwipeThrough();
  return (
    <button
      type="button"
      className="foot-topic"
      aria-label={`Show grammar: ${title}, ${n} on screen`}
      // The line is a live region for the place; the button is not part of what it says.
      aria-live="off"
      {...fingers}
      onClick={(e) => {
        if (endsSwipe(e)) return;
        onShow();
        // Pressed with the keyboard, the focus goes on to the chip that takes its place.
        if (e.detail === 0)
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>(".gfocus-topic")?.focus({ preventScroll: true }),
          );
      }}
    >
      <span className="foot-topic-mark" aria-hidden />
      <span ref={name} className="foot-topic-title">
        {title}
      </span>
      <span className="foot-topic-count">, {n}</span>
    </button>
  );
}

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
  topic = null,
  chip = false,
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
  /** Show grammar's topic, named here while its chip is away. */
  topic?: FootTopic | null;
  /** The chip stands in this line: a computer with the bars shown. */
  chip?: boolean;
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
    if (atBottom) return { pct: 100, minutes: 0 };
    let words = 0;
    let before = 0;
    for (const p of flowPlans)
      for (const t of p.tokens) {
        if (!isWord(t)) continue;
        words++;
        if ((data.tokens[t.i]?.start ?? 0) < flowChar) before++;
      }
    const pct = words > 0 ? Math.round((before / words) * 100) : 0;
    return { pct, minutes };
  }, [book, data, flowPlans, flowChar, minutes, atBottom]);
  /** The middle of the line is taken: the two facts stand at its ends. */
  const parted = topic !== null || chip;
  const name = topic ? <TopicName {...topic} /> : null;
  return book ? (
    <div className="book-chrome" {...(parted ? { "data-topic": "" } : {})}>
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
          {name}
          <span>{timeLeft.left}</span>
        </p>
      ) : null}
    </div>
  ) : (
    <div className="book-chrome" {...(parted ? { "data-topic": "" } : {})}>
      <p className="book-left scroll-left">
        {scrollLeft && parted ? (
          <>
            <span>{scrollLeft.pct}% read</span>
            {name}
            <span>{scrollLeft.minutes} min left</span>
          </>
        ) : scrollLeft ? (
          `${scrollLeft.pct}% read, ${scrollLeft.minutes} min left`
        ) : (
          name
        )}
      </p>
    </div>
  );
}
