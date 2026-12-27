/**
 * The columns of Words. A phone has one, with everything under each other. On a computer the room
 * that the page has decides whether the card lies over the right side of the list or is a sheet.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useIsComputer } from "../../shell/isComputer.js";
import "./wordsColumns.css";

/** 0 is a phone. With 2 the card has a place over the list. */
type Columns = 0 | 1 | 2;

/** Beside the card the word needs its room too. Larger text needs more, so this is in px at the usual size. */
const TWO = 760;
const USUAL_TEXT = 14.5;

export function WordsColumns({ children }: { children: (cols: Columns) => ReactNode }) {
  const computer = useIsComputer(false);
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState<Columns | null>(null);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!computer || !el) return;
    const root = document.documentElement;
    const look = () => {
      const text = parseFloat(getComputedStyle(document.documentElement).fontSize) || USUAL_TEXT;
      const room = (el.offsetWidth * USUAL_TEXT) / text;
      setCols(room >= TWO ? 2 : 1);
      // The card at rest ends with the window, whatever stands over the columns.
      const page = document.getElementById("content");
      const top = page
        ? el.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop
        : 0;
      el.style.setProperty("--wp-y", `${Math.round(top)}px`);
      if (page) el.style.setProperty("--wp-h", `${page.clientHeight}px`);
      // How far the page goes on past the list: the card stands at its edge.
      if (page) {
        const edge = page.getBoundingClientRect().left + page.clientWidth;
        const out = Math.max(0, edge - el.getBoundingClientRect().right);
        el.style.setProperty("--wp-out", `${out}px`);
      }
      // The word's sheet, where the card has no place over the list, stands over the page alone.
      if (page) root.style.setProperty("--sheet-left", `${page.getBoundingClientRect().left}px`);
    };
    look();
    const sizes = new ResizeObserver(look);
    sizes.observe(el);
    if (el.parentElement) sizes.observe(el.parentElement);
    window.addEventListener("resize", look);
    return () => {
      sizes.disconnect();
      root.style.removeProperty("--sheet-left");
      window.removeEventListener("resize", look);
    };
  }, [computer]);
  // Measured before the first drawing, so no one sees the page change its columns.
  const now = computer ? cols : 0;
  return (
    <div ref={grid} className="wp-grid" data-cols={now || undefined}>
      {now === null ? null : children(now)}
    </div>
  );
}
