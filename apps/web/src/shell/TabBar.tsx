/**
 * The phone's tab bar: Today, Library, Words, Practice, and More for the rest. Its height is
 * written to --tabbar-h, so the page, toasts and More sit on it at any text size.
 */
import { Link } from "@tanstack/react-router";
import { BookOpen, Dumbbell, Ellipsis, Languages, Lighthouse } from "lucide-react";
import { memo, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { FeedbackDot } from "../feedback/FeedbackSheet.js";
import { NEW_TEXTS } from "../texts050.js";
import type { Tab } from "./pages.js";

const TABS = [
  ["today", "/", "Today", <Lighthouse key="t" size={24} />],
  ["library", "/library", "Library", <BookOpen key="l" size={24} />],
  ["words", "/words", "Words", <Languages key="w" size={24} />],
  ["practice", "/practice", "Practice", <Dumbbell key="p" size={24} />],
] as const satisfies readonly (readonly [Tab, string, string, ReactNode])[];

export const TabBar = memo(function TabBar({
  here,
  waiting,
  moreButton,
  moreOpen,
  onMore,
}: {
  here: Tab | null;
  /** There are lessons left today: a dot on Today. */
  waiting: boolean;
  moreButton: RefObject<HTMLButtonElement | null>;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current!;
    const root = document.documentElement.style;
    const names = [...el.querySelectorAll<HTMLElement>(".nav-label")];
    const measure = () => {
      // Large text: when a name is wider than its tab, the icons stand alone. The names stay for a
      // screen reader, at their own width, so they are measured the same way then.
      el.toggleAttribute(
        "data-icons",
        names.some((n) => n.scrollWidth > n.parentElement!.clientWidth),
      );
      // Hidden (the keyboard, a book page) it takes no room, and the sheet's own rule says so.
      if (el.offsetHeight) root.setProperty("--tabbar-measured", `${el.offsetHeight}px`);
    };
    const observer = new ResizeObserver(measure);
    // The phone's insets are padding: only the border box grows with them.
    observer.observe(el, { box: "border-box" });
    for (const n of names) observer.observe(n);
    measure();
    return () => {
      observer.disconnect();
      root.removeProperty("--tabbar-measured");
    };
  }, []);
  const onMorePages = here === "more" && !moreOpen;
  return (
    // "sidebar": the rules that hide or lift the bar (keyboard, book pages, focus) know it so.
    <nav ref={bar} className="sidebar tabbar" aria-label="Main">
      {TABS.map(([tab, to, label, icon]) => (
        <Link
          key={tab}
          to={to}
          className="nav-link"
          activeOptions={{ exact: true, includeSearch: false }}
          // A tab changes the content at once; only its pill moves.
          viewTransition={false}
          data-active={here === tab && !moreOpen ? true : undefined}
          aria-current={here === tab ? "page" : undefined}
          aria-label={tab === "today" && waiting ? NEW_TEXTS.todayWaiting : undefined}
          // With More open, a tap on the tab of the page under it closes the sheet: no page change does.
          onClick={moreOpen ? onMore : undefined}
        >
          <span className="nav-icon">{icon}</span>
          <span className="nav-label">{label}</span>
          {tab === "today" && waiting ? <span className="tab-dot" aria-hidden /> : null}
        </Link>
      ))}
      <button
        ref={moreButton}
        type="button"
        className="nav-link nav-more"
        data-active={onMorePages ? true : undefined}
        aria-current={here === "more" ? "true" : undefined}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        onClick={onMore}
      >
        <span className="nav-icon">
          <Ellipsis size={24} />
        </span>
        <span className="nav-label">More</span>
        <FeedbackDot />
      </button>
    </nav>
  );
});
