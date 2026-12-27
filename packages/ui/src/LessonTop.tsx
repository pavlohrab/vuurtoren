import { Undo2, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Button } from "./Button.js";
import { Count } from "./Count.js";
import { motionAttr, useMotion } from "./motion.js";
import { countText, formatNumber } from "./numbers.js";

export interface LessonTopProps {
  /** The × button's name. */
  close: string;
  onClose: () => void;
  /** How far the bar is filled, 0 to 1. */
  share: number;
  /** The bar in words, "6 of 10". */
  barText: string;
  /** Left out, the row under the bar is not there. */
  counts?: { answered: number; toRetry: number; toGo: number; unit: "exercise" | "card" };
  /** Review's Undo at the end of the bar; dim until there is an answer to take back. */
  undo?: { onUndo: () => void; ready: boolean; showKey: boolean };
  /** A sound plays: a screen reader hears the new counts when it is over. */
  quiet?: boolean;
  /** The screen's own Movement setting; off moves as under reduced motion. */
  motion?: boolean;
}

const UNITS = {
  exercise: { bar: "This lesson", one: "exercise to go", other: "exercises to go" },
  card: { bar: "Review", one: "card to go", other: "cards to go" },
} as const;

export interface LessonLineProps {
  /** The × button's name. */
  close: string;
  onClose: () => void;
  /** The bar's name, "This lesson". */
  bar: string;
  /** How far the bar is filled, 0 to 1. */
  share: number;
  /** The bar in words, "6 of 10". */
  barText: string;
  /** `useMotion`'s answer. */
  moves: boolean;
  /** What stands at its end. */
  children?: ReactNode;
}

/** The line with × and the bar, alone: an exam has no counts under it. */
export function LessonLine(p: LessonLineProps) {
  return (
    <div className="k-lesson-line">
      <Button
        variant="ghost"
        icon
        className="k-lesson-close"
        aria-label={p.close}
        onClick={p.onClose}
      >
        <X size={20} strokeWidth={1.5} aria-hidden />
      </Button>
      <div
        className="k-lesson-bar"
        role="progressbar"
        aria-label={p.bar}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(p.share * 100)}
        aria-valuetext={p.barText}
        style={{ "--share": p.share } as CSSProperties}
        {...motionAttr(p.moves)}
      />
      {p.children}
    </div>
  );
}

/**
 * The top of a lesson and of Review: ×, the bar, and one row of counts under
 * them. A count of 0 is hidden and keeps its place.
 */
export function LessonTop(p: LessonTopProps) {
  const { answered, toRetry, toGo } = p.counts ?? { answered: 0, toRetry: 0, toGo: 0 };
  const { undo } = p;
  const words = UNITS[p.counts?.unit ?? "card"];
  const moves = useMotion(p.motion);
  const share = Math.min(1, Math.max(0, p.share || 0));

  const line = [
    answered ? `${formatNumber(answered)} answered` : "",
    toRetry ? `${formatNumber(toRetry)} to retry` : "",
    toGo ? countText(toGo, words.one, words.other) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const [said, setSaid] = useState(line);
  if (!p.quiet && said !== line) setSaid(line);

  const cell = (value: number, text: string) => (
    <span style={value ? undefined : { visibility: "hidden" }}>
      <Count value={value} className="k-lesson-num" animated={moves} /> <span>{text}</span>
    </span>
  );
  return (
    <>
      <LessonLine
        close={p.close}
        onClose={p.onClose}
        bar={words.bar}
        share={share}
        barText={p.barText}
        moves={moves}
      >
        {undo ? (
          <button
            type="button"
            className="k-link k-link--sm k-lesson-undo"
            aria-disabled={undo.ready ? undefined : true}
            aria-keyshortcuts={undo.showKey ? "Z" : undefined}
            onClick={() => {
              if (undo.ready) undo.onUndo();
            }}
          >
            <Undo2 size={14} strokeWidth={1.5} aria-hidden />
            Undo
            {undo.showKey ? (
              <kbd className="k-key" aria-hidden>
                Z
              </kbd>
            ) : null}
          </button>
        ) : null}
      </LessonLine>
      {p.counts ? (
        <div className="k-lesson-counts">
          <span className="k-sr" role="status">
            {said}
          </span>
          <div className="k-lesson-nums" aria-hidden>
            {cell(answered, "answered")}
            {cell(toRetry, "to retry")}
            {cell(toGo, toGo === 1 ? words.one : words.other)}
          </div>
        </div>
      ) : null}
    </>
  );
}
