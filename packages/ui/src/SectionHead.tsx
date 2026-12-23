import type { ReactNode } from "react";

/** A section's title, with a quiet link or a "…" at the right (element 1). */
export function SectionHead({
  title,
  id,
  action,
}: {
  title: string;
  /** The heading's id, for the section's `aria-labelledby`. */
  id: string;
  action?: ReactNode;
}) {
  return (
    <div className="k-section-head k-section-head--page">
      <h2 className="k-section-title" id={id}>
        {title}
      </h2>
      {action}
    </div>
  );
}
