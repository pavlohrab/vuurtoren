import { ArrowRight, ChevronRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { type LinkElement, Opener } from "./Opener.js";

interface RowContent {
  icon?: ReactNode;
  label: ReactNode;
  /** A line under the label. Dutch words in it stand in a `<span lang="nl">`. */
  line?: ReactNode;
  /** Takes the arrow's place; `null` leaves the row with no end mark, as in More. */
  end?: ReactNode;
  /** The sign of a row with no `end` of its own: the long arrow, or in Settings the small angle. */
  go?: "arrow" | "angle";
  /**
   * Facts in columns of one width between the label and the end mark, for a wide row on a
   * computer. In a narrow list they go under the label.
   */
  cols?: ReactNode[];
}

/** A button with `onOpen`, or a link with `link={<Link to="…" />}`. */
export type RowLinkProps = RowContent &
  (
    | {
        onOpen: () => void;
        /** What it opens is being prepared: a spinner stands at its end. */
        busy?: boolean;
        /** It takes no press, and its line says why. */
        disabled?: boolean;
        link?: never;
      }
    | { link: LinkElement; onOpen?: never; busy?: never; disabled?: never }
  );

/** A row that opens something. It stands in a `li` of a `.k-list`. */
export function RowLink(p: RowLinkProps) {
  const { icon, label, line, end, go, cols, onOpen, link, busy, disabled } = p;
  const Go = go === "angle" ? ChevronRight : ArrowRight;
  return (
    <Opener
      className={cols?.length ? "k-row k-rowlink k-rowlink--cols" : "k-row k-rowlink"}
      link={link}
      onOpen={onOpen}
      busy={busy}
      disabled={disabled}
    >
      {icon ? (
        <span className="k-row-ic" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="k-row-main">
        <span className="k-row-title">{label}</span>{" "}
        {line ? <span className="k-row-hint">{line}</span> : null}
      </span>{" "}
      {cols?.length ? (
        <span className="k-row-cols">
          {cols.map((col, i) => (
            // A column is known by its place.
            <Fragment key={i}>
              <span className="k-row-col">{col}</span>{" "}
            </Fragment>
          ))}
        </span>
      ) : null}
      {busy ? (
        <span className="k-spinner" aria-hidden="true" />
      ) : end === undefined ? (
        <Go size={16} className="k-row-go" aria-hidden />
      ) : end === null ? null : (
        <span className="k-row-end">{end}</span>
      )}
    </Opener>
  );
}
