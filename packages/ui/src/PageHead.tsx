import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

export interface PageHeadProps {
  /** The page's only h1. */
  title: ReactNode;
  /** At most one line under it. */
  line?: ReactNode;
  /** At most one secondary action, at the right of the title row. */
  action?: ReactNode;
  /** The caller's link to the page above. */
  back?: ReactNode;
  /**
   * The title takes the focus as the page opens, so a screen reader starts there.
   */
  focusOnOpen?: boolean;
}

/** The smallest a title gets, as a part of its size. A word that needs less is broken. */
const SMALLEST = 0.6;

/** Large text on a narrow phone: the title gets smaller until its longest word fits on a line. */
function fitTitle(el: HTMLElement) {
  el.style.removeProperty("--title-fit");
  el.dataset["measure"] = "";
  const part = Math.floor((el.clientWidth / el.scrollWidth) * 100) / 100;
  delete el.dataset["measure"];
  if (part < 1 && part >= SMALLEST) el.style.setProperty("--title-fit", String(part));
}

/** The head every page starts with (element 3). */
export function PageHead({ title, line, action, back, focusOnOpen = true }: PageHeadProps) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnOpen) h1.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);
  useLayoutEffect(() => fitTitle(h1.current!), [title]);
  // The room and the size of the text change while the page is open, and the font comes later.
  useEffect(() => {
    const el = h1.current!;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => fitTitle(el));
    observer.observe(el);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, []);
  return (
    <header className="k-pagehead">
      {back ? <div className="k-pagehead-back">{back}</div> : null}
      <div className="k-pagehead-row">
        <h1
          ref={h1}
          className="k-pagehead-title"
          tabIndex={-1}
          data-focus-from-open={focusOnOpen ? "" : undefined}
        >
          {title}
        </h1>
        {action ? <div className="k-pagehead-action">{action}</div> : null}
      </div>
      {line ? <p className="k-pagehead-line">{line}</p> : null}
    </header>
  );
}
