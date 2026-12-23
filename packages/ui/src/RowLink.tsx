import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { type LinkElement, Opener } from "./Opener.js";

interface RowContent {
  icon?: ReactNode;
  label: ReactNode;
  /** A line under the label. Dutch words in it stand in a `<span lang="nl">`. */
  line?: ReactNode;
  /** Takes the arrow's place; `null` leaves the row with no end mark, as in More. */
  end?: ReactNode;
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

/** A row that opens something (element 5). It stands in a `li` of a `.k-list`. */
export function RowLink(p: RowLinkProps) {
  const { icon, label, line, end, onOpen, link, busy, disabled } = p;
  return (
    <Opener className="k-row k-rowlink" link={link} onOpen={onOpen} busy={busy} disabled={disabled}>
      {icon ? (
        <span className="k-row-ic" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="k-row-main">
        <span className="k-row-title">{label}</span>{" "}
        {line ? <span className="k-row-hint">{line}</span> : null}
      </span>{" "}
      {busy ? (
        <span className="k-spinner" aria-hidden="true" />
      ) : end === undefined ? (
        <ArrowRight size={16} className="k-row-go" aria-hidden />
      ) : end === null ? null : (
        <span className="k-row-end">{end}</span>
      )}
    </Opener>
  );
}
