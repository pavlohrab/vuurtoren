import { type ReactNode, useEffect, useRef } from "react";
import { useFitTitle } from "./fitTitle.js";

export interface PageHeadProps {
  /** The page's only h1, but for `titleAs`. */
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
  /**
   * `p` for the name of an area over a page with a title of its own, as Settings: that title is
   * the h1 and takes the focus.
   */
  titleAs?: "h1" | "p";
}

/** The smallest a title gets, as a part of its size. A word that needs less is broken. */
const SMALLEST = 0.6;

/** The head every page starts with. */
export function PageHead({
  title,
  line,
  action,
  back,
  titleAs: Title = "h1",
  focusOnOpen = Title === "h1",
}: PageHeadProps) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnOpen) h1.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);
  // Large text on a narrow phone.
  useFitTitle(h1, (el) => el, SMALLEST, title);
  return (
    <header className="k-pagehead">
      {back ? <div className="k-pagehead-back">{back}</div> : null}
      <div className="k-pagehead-row">
        <Title
          ref={h1}
          className="k-pagehead-title"
          tabIndex={Title === "h1" ? -1 : undefined}
          data-focus-from-open={focusOnOpen ? "" : undefined}
        >
          {title}
        </Title>
        {action ? <div className="k-pagehead-action">{action}</div> : null}
      </div>
      {line ? <p className="k-pagehead-line">{line}</p> : null}
    </header>
  );
}
