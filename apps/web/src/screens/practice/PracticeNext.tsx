/** What Practice offers next, on its sheet on a computer. */
import { Link } from "@tanstack/react-router";
import { Lighthouse } from "lucide-react";
import { Button, Lit, NextUp, Skeleton } from "@app/ui";
import type { Slips } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { dayLine, type Failed, type StartChosen } from "./PracticeGroups.js";
import { EMPTY, useEmptyAction } from "./PracticeEmpty.js";
import { Said } from "./Said.js";
import { usePlace } from "./usePlace.js";
import type { PracticeSlips } from "./usePracticeSlips.js";

/** Your mistakes; without them the words you met, and then more new words. */
export const nextOf = (slips: Slips | undefined): "mistakes" | "met" | "more" | null =>
  slips?.mistakes ? "mistakes" : slips?.met ? "met" : slips?.more ? "more" : null;

const NAMES = {
  mistakes: "Your mistakes this week",
  met: "Words you met while reading",
  more: "More new words",
};

/** Words beside each other, each lit and kept together while it fits. */
export function LitWords({ words, more = false }: { words: string[]; more?: boolean }) {
  return (
    <span className="pr-words">
      {words.map((word) => (
        <span key={word}>
          <Lit text={word} spans={[[0, word.length]]} />
        </span>
      ))}
      {more ? <span>…</span> : null}
    </span>
  );
}

/** The day with Today's own number, beside the title: opens Today. */
export function DayButton({ view, unseen }: { view: TodayView | undefined; unseen: boolean }) {
  const line = dayLine(view);
  return (
    <Link
      to="/"
      className="k-btn k-btn--secondary pr-day"
      aria-label={line ? `${line}. Open Today` : "Open Today"}
      // Until the word mode is known it holds its place, and nobody sees it.
      {...(unseen ? { "aria-hidden": true, style: { visibility: "hidden" as const } } : {})}
    >
      <Lighthouse size={18} aria-hidden />
      {line ?? <Skeleton style={{ width: "8.5rem", height: "0.8em" }} />}
    </Link>
  );
}

export function PracticeNext({
  slips,
  fresh,
  error,
  retry,
  empty,
  onStart,
  busy,
  failed,
}: PracticeSlips & {
  /** Nothing to practice yet. Undefined until it is known. */
  empty: boolean | undefined;
  onStart: StartChosen;
  busy: string | null;
  failed: Failed | null;
}) {
  const id = nextOf(slips);
  const known = !!slips && (id !== null || empty !== undefined);
  const [ref, height] = usePlace("next.computer", 74, known && !error, !id && !empty);
  if (error)
    return <ErrorNotice error={error} title="The words could not be loaded." onRetry={retry} />;
  if (!known) return height > 0 ? <NextWaits height={height} /> : null;
  if (empty)
    return (
      <div ref={ref} className="pr-empty">
        <EmptyNext />
      </div>
    );
  if (!id) return null;
  const { keys, words } = slips[id]!;
  const lesson = id === "more" ? id : { keys };
  const held = fresh === "now" || busy === id ? undefined : fresh === "old" ? "hidden" : "shown";
  return (
    <>
      <div
        ref={ref}
        className="pr-next"
        data-held={held}
        aria-hidden={held === "hidden" || undefined}
      >
        <NextUp
          name={
            <>
              {NAMES[id]} <span className="pr-count">{keys.length}</span>
            </>
          }
          state={id === "met" ? slips.met!.title : undefined}
          line={<LitWords words={words} />}
          action={
            <Button
              variant="primary"
              size="lg"
              busy={busy === id}
              {...(held ? { "aria-disabled": true } : {})}
              onClick={() => {
                if (!held) onStart(lesson, id);
              }}
            >
              Practice these words
              {busy === id ? <span className="k-spinner" aria-hidden="true" /> : null}
            </Button>
          }
        />
      </div>
      <Said failed={failed} from={id} lesson={lesson} onStart={onStart} />
    </>
  );
}

function EmptyNext() {
  return <NextUp name={EMPTY.title} state={EMPTY.line} action={useEmptyAction("lg")} />;
}

/**
 * Quiet bars in NextUp's frame, as high as the next thing was on the last visit. Not NextUp: its
 * heading is as wide as its text, so a bar in it has no width.
 */
export const NextWaits = ({ height }: { height: number }) => (
  // `clip`, as `hidden` would move the bars down in the frame.
  <div className="pr-wait" style={{ height, overflow: "clip" }} aria-hidden="true">
    <div className="k-nx">
      <div className="k-nx-main">
        <Skeleton className="k-psheet-wait-name" style={{ height: 24 }} />
        <Skeleton className="k-psheet-wait-line" style={{ height: 38 }} />
      </div>
      <div className="k-nx-act">
        <Skeleton className="k-psheet-wait-go" style={{ height: 48 }} />
      </div>
    </div>
  </div>
);
