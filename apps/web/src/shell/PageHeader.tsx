import type { ReactNode } from "react";

/**
 * The older page header (docs/dev/design-system.md, Page header), still used by the lesson, its
 * summary, the topic lesson and Practice with chosen words. The other screens use `PageHead` of
 * `@app/ui`. It has the title (the page's h1), one line on what the page is for, and the actions
 * on the right (at most one primary). Sub-pages pass a `back` link that sits above the title.
 */
export function PageHeader({
  title,
  lede,
  actions,
  back,
}: {
  title: ReactNode;
  lede?: ReactNode;
  actions?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <header className="page-head">
      {back ? <div className="page-back">{back}</div> : null}
      <h1 className="page-title">{title}</h1>
      {actions ? (
        <div className="page-actions" role="group" aria-label="Page actions">
          {actions}
        </div>
      ) : null}
      {lede ? <p className="page-lede">{lede}</p> : null}
    </header>
  );
}
