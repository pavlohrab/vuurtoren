import type { ReactNode } from "react";

/** The one mounted card on a page (element 10). With `as="div"` a `label` makes it a named group. */
export function Plate({
  children,
  as: Tag = "section",
  label,
}: {
  children: ReactNode;
  as?: "section" | "div";
  label?: string;
}) {
  return (
    <Tag className="k-plate" role={Tag === "div" && label ? "group" : undefined} aria-label={label}>
      {children}
    </Tag>
  );
}
