import { type ReactNode, useEffect, useRef } from "react";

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
   * The title takes the focus as the page opens, so a screen reader starts there. Not from an
   * element with `data-keeps-focus`.
   */
  focusOnOpen?: boolean;
}

/** The head every page starts with (element 3). */
export function PageHead({ title, line, action, back, focusOnOpen = true }: PageHeadProps) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnOpen && !document.activeElement?.matches("[data-keeps-focus]"))
      h1.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);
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
