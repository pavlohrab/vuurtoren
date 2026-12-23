import { Fragment, type ReactNode } from "react";

export interface SlipProps {
  title: string;
  /** The slip's number, on its own line under the title. */
  big?: string;
  /** Dutch words. */
  words?: string[];
  /** The words are mistakes: each is underlined. */
  missed?: boolean;
  line?: string;
  onOpen: () => void;
  /** What it opens is being prepared: it takes no second press. */
  busy?: boolean;
  /** Shown under the slip, outside its button, so it may hold a button of its own. */
  error?: ReactNode;
  /** 0 to 100, drawn under the line. The line says the number. */
  meter?: number;
}

/** A small framed button (element 10). Slips stand in a `.k-slips` box, two in a row. */
export function Slip({ title, big, words, missed, line, onOpen, busy, error, meter }: SlipProps) {
  return (
    <div className="k-slip-cell">
      <button
        type="button"
        className="k-slip"
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) onOpen();
        }}
      >
        <span className="k-slip-head">
          <span className="k-slip-t">{title}</span>{" "}
          {big ? <span className="k-slip-n">{big}</span> : null}
        </span>{" "}
        <span className="k-slip-foot">
          {words?.length ? (
            <span className="k-slip-w" lang="nl">
              {missed
                ? words.map((word, i) => (
                    <Fragment key={word}>
                      {i ? ", " : null}
                      <u>{word}</u>
                    </Fragment>
                  ))
                : words.join(", ")}
            </span>
          ) : null}{" "}
          {line ? <span className="k-slip-line">{line}</span> : null}
          {meter === undefined ? null : (
            <span className="k-meter" aria-hidden="true">
              <i style={{ width: `${meter}%` }} />
            </span>
          )}
        </span>
        {busy ? <span className="k-spinner" aria-hidden="true" /> : null}
      </button>
      {error}
    </div>
  );
}
