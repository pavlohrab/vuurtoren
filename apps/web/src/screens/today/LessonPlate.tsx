/** The lesson card: the next lesson of the day, how long it takes, what it holds, and Start. */
import { Link } from "@tanstack/react-router";
import { holdsLine } from "@app/core";
import type { TodayView } from "../../services/types.js";
import { nextLine } from "../../todayText.js";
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

export function LessonPlate({ view, quiet = false }: { view: TodayView; quiet?: boolean }) {
  const { next, progress } = view;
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
        action={
          <Link to="/review" search={{ from: "today" }} className={button}>
            Start
          </Link>
        }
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
      line={
        <>
          <span>{nextLine(view) ?? <Bar width="60%" />}</span>
          <span>{second ?? <Bar width="54%" />}</span>
        </>
      }
      action={
        <Link to="/lesson" search={{ from: "today" }} className={button}>
          {begun ? "Go on" : "Start lesson"}
        </Link>
      }
      beam={{
        lessons: of,
        done: index - 1 + (left === null ? 0 : done / (done + left)),
        lit: index > 1 || begun,
      }}
    />
  );
}
