/** The lesson card: the next lesson of the day, how long it takes, what it holds, and Start. */
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { holdsLine } from "@app/core";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { awayLine, nextLine } from "../../todayText.js";
import { answersSaved, isSaving } from "../answerSaves.js";
import { CommonWordsLine } from "./CommonWords.js";
import { NextLevel } from "./NextLevel.js";
import { Bar, PlateRows } from "./PlateRows.js";
import { TodaySkeleton } from "./TodaySkeleton.js";

const capital = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

/** The step of the list that lesson `index` belongs to; null while that is not known. */
function stepName(view: TodayView, index: number): string | null {
  if (view.stepNames.length === 1) return view.stepNames[0]!;
  const holds = view.holds[index - 1];
  if (!holds) return null;
  const kind = holds.grammar > 0 ? "grammar" : "words";
  return view.stepNames[view.plan.steps.findIndex((s) => s.kind === kind)] ?? null;
}

/** Start waits this long for the new card (ms), and then opens the lesson as it is. */
const CARD_WAIT = 2000;

/**
 * Start opens the lesson that the card says. When the card is known to be old, it waits until the
 * day is read again; `waiting` is true meanwhile.
 */
function useStart() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [waiting, setWaiting] = useState(false);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /** Until a read has ended. A sync cancels the one under way, and the wait for it ends too early. */
  const readAgain = async (waits: () => boolean) => {
    await answersSaved();
    const ended = () => {
      const day = qc.getQueryState(TODAY_KEY);
      return day ? day.dataUpdateCount + day.errorUpdateCount : 0;
    };
    const before = ended();
    do await qc.refetchQueries({ queryKey: TODAY_KEY }, { cancelRefetch: false });
    while (waits() && ended() === before);
  };
  const open = async () => {
    let waits = true;
    await Promise.race([
      readAgain(() => waits && here.current),
      new Promise((r) => setTimeout(r, CARD_WAIT)),
    ]);
    waits = false;
    if (!here.current) return;
    const now = qc.getQueryData<TodayView | null>(TODAY_KEY);
    if (now?.counting || (now?.next && !("review" in now.next)))
      await navigate({ to: "/lesson", search: { from: "today" } });
    if (here.current) setWaiting(false);
  };
  const onClick = (e: MouseEvent) => {
    // A new tab or window reads the day itself.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!waiting && !isSaving() && !qc.getQueryState(TODAY_KEY)?.isInvalidated) return;
    e.preventDefault();
    if (waiting) return;
    setWaiting(true);
    void open();
  };
  return { waiting, onClick };
}

export function LessonPlate({ view, quiet = false }: { view: TodayView; quiet?: boolean }) {
  const { next, progress } = view;
  const { waiting, onClick } = useStart();
  // Nothing is known of a list that is still made.
  if (!next) return <TodaySkeleton />;
  const button = `k-btn k-btn--lg k-btn--${quiet ? "secondary" : "primary"}`;
  if ("review" in next) {
    const holds = { cards: next.review, newWords: 0, exercises: 0, checks: 0, grammar: 0 };
    return (
      <PlateRows
        view={view}
        title="Review"
        line={capital(holdsLine({ ...holds, from: null }))}
        note={awayLine(view)}
        action={
          <Link to="/review" search={{ from: "today" }} className={button}>
            Start
          </Link>
        }
        under={<NextLevel />}
        beam={{ lessons: progress.lessons, done: progress.lessons, lit: true }}
      />
    );
  }
  const { index, of, left, done } = next;
  const begun = done > 0;
  const holds = view.holds[index - 1];
  const second = begun
    ? left === null
      ? null
      : `You stopped after ${done} of ${done + left}`
    : holds
      ? capital(holdsLine(holds))
      : null;
  return (
    <PlateRows
      view={view}
      title={stepName(view, index)}
      note={awayLine(view)}
      line={
        <>
          <span>{nextLine(view) ?? <Bar width="60%" />}</span>
          <span>{second ?? <Bar width="54%" />}</span>
        </>
      }
      action={
        <Link
          to="/lesson"
          search={{ from: "today" }}
          className={button}
          aria-busy={waiting || undefined}
          onClick={onClick}
        >
          {waiting ? <span className="k-spinner" aria-hidden="true" /> : null}
          {begun ? "Go on" : "Start lesson"}
        </Link>
      }
      under={
        <>
          <CommonWordsLine view={view} />
          <NextLevel />
        </>
      }
      beam={{
        lessons: of,
        done: index - 1 + (left === null ? 0 : done / (done + left)),
        lit: index > 1 || begun,
      }}
    />
  );
}
