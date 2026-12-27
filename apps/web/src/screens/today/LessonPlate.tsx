/** The card of the day: its flashcards or its lesson, how long that takes, what it holds, and Continue. */
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { PART_NAMES, awayLine, nextHolds, nextLine, openPart } from "../../todayText.js";
import { answersSaved, isSaving } from "../answerSaves.js";
import { CommonWordsLine } from "./CommonWords.js";
import { NextLevel } from "./NextLevel.js";
import { Bar, PlateRows } from "./PlateRows.js";
import { TodaySkeleton } from "./TodaySkeleton.js";

/** Continue opens the flashcards while one is open, and else the lesson. */
const wayOf = (view: TodayView) =>
  view.parts[openPart(view)]?.kind === "cards" ? "/review" : "/lesson";

const capital = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

/** Continue waits this long for the new card (ms), and then goes on as the old one says. */
const CARD_WAIT = 2000;

/**
 * Continue opens what the card says. When the card is known to be old, it waits until the day is
 * read again; `waiting` is true meanwhile.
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
    if (now?.next) await navigate({ to: wayOf(now), search: { from: "today" } });
    else if (now?.counting) await navigate({ to: "/lesson", search: { from: "today" } });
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
  const { waiting, onClick } = useStart();
  const part = view.parts[openPart(view)];
  // Nothing is known of a list that is still made.
  if (!part) return <TodaySkeleton />;
  const holds = nextHolds(view);
  return (
    <PlateRows
      view={view}
      title={PART_NAMES[part.kind]}
      note={awayLine(view)}
      line={
        <>
          <span>{nextLine(view) ?? <Bar width="60%" />}</span>
          <span>{holds === null ? <Bar width="54%" /> : capital(holds)}</span>
        </>
      }
      action={
        <Link
          to={wayOf(view)}
          search={{ from: "today" }}
          className={`k-btn k-btn--lg k-btn--${quiet ? "secondary" : "primary"}`}
          aria-busy={waiting || undefined}
          onClick={onClick}
        >
          {waiting ? <span className="k-spinner" aria-hidden="true" /> : null}
          Continue
        </Link>
      }
      under={
        <>
          <CommonWordsLine view={view} />
          <NextLevel />
        </>
      }
    />
  );
}
