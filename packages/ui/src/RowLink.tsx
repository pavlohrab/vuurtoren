import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

/** A row that opens something (element 5). It stands in a `li` of a `.k-list`. */
export function RowLink({
  icon,
  label,
  line,
  onOpen,
  end,
}: {
  icon?: ReactNode;
  label: string;
  line?: string;
  onOpen: () => void;
  /** Takes the arrow's place; `null` leaves the row with no end mark, as in More. */
  end?: ReactNode;
}) {
  return (
    <button type="button" className="k-row k-rowlink" onClick={onOpen}>
      {icon ? (
        <span className="k-row-ic" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="k-row-main">
        <span className="k-row-title">{label}</span>{" "}
        {line ? <span className="k-row-hint">{line}</span> : null}
      </span>{" "}
      {end === undefined ? (
        <ArrowRight size={16} className="k-row-go" aria-hidden />
      ) : end === null ? null : (
        <span className="k-row-end">{end}</span>
      )}
    </button>
  );
}
