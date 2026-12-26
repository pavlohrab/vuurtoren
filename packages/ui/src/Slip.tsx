import { Fragment, type ReactNode } from "react";
import { Meter } from "./Meter.js";
import { type LinkElement, Opener } from "./Opener.js";

interface SlipContent {
  title: ReactNode;
  /** The slip's number, under the title, and on a phone at its right. */
  big?: string;
  /** Dutch words. */
  words?: string[];
  /** The words are mistakes: each is underlined. */
  missed?: boolean;
  line?: string;
  /** Shown under the slip, outside its button, so it may hold a button of its own. */
  error?: ReactNode;
  /** 0 to 100, drawn under the line. The line says the number. */
  meter?: number;
}

/** A button with `onOpen`, or a link with `link={<Link to="…" />}`. */
export type SlipProps = SlipContent &
  (
    | {
        onOpen: () => void;
        /** What it opens is being prepared: it takes no second press. */
        busy?: boolean;
        link?: never;
      }
    | { link: LinkElement; onOpen?: never; busy?: never }
    /** Held while its content is read again: no button. `hidden` also hides content known to be old. */
    | { held: "shown" | "hidden"; onOpen?: never; link?: never; busy?: never }
  );

/** A small framed button or link. Slips stand in a `.k-slips` box, two in a row. */
export function Slip(p: SlipProps) {
  const { title, big, words, missed, line, onOpen, link, busy, error, meter } = p;
  const held = "held" in p ? p.held : undefined;
  return (
    <div className="k-slip-cell" data-held={held} aria-hidden={held === "hidden" || undefined}>
      <Opener className="k-slip" link={link} onOpen={onOpen} busy={busy}>
        <span className="k-slip-head">
          <span className="k-slip-t">{title}</span>{" "}
          {big ? <span className="k-slip-n">{big}</span> : null}
        </span>{" "}
        <span className="k-slip-foot">
          {words?.length ? (
            <span className="k-slip-w" lang="nl">
              {missed
                ? words.map((word, i) => (
                    <Fragment key={i}>
                      {i ? ", " : null}
                      <u>{word}</u>
                    </Fragment>
                  ))
                : words.join(", ")}
            </span>
          ) : null}{" "}
          {line ? <span className="k-slip-line">{line}</span> : null}
          {meter === undefined ? null : <Meter value={meter} />}
        </span>
        {busy ? <span className="k-spinner" aria-hidden="true" /> : null}
      </Opener>
      {error}
    </div>
  );
}
