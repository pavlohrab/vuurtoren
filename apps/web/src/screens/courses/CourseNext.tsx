/** The unit to go on with, on the sheet of Courses and of a course on a computer. */
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Meter, NextUp, Skeleton } from "@app/ui";
import type { CourseView, UnitRow } from "../../services/courseTypes.js";
import { NextWaits } from "../practice/PracticeNext.js";
import { usePlace } from "../practice/usePlace.js";
import { unitFinished, unitToContinue } from "./lastUnit.js";
import { exercisesDone, useUnitSentences, wordsKnown } from "./unitLine.js";

/** "Dag!" says nothing about the unit. */
const threeWords = (s: string) => (s.match(/[\p{L}\p{N}'’-]+/gu)?.length ?? 0) >= 3;

/**
 * What the sheet has: `waits`, the bars until the course is read, and `next`. The unit's Dutch line
 * comes later in its own room, because it can wait for the language server. `on` is false on a
 * phone, which has no sheet. `none`: there is nothing to wait for.
 */
export function useCourseNext(
  page: "courses" | "course",
  view: CourseView | undefined,
  on: boolean,
  none = false,
): { waits: ReactNode; next: ReactNode } {
  const row = view && unitToContinue(view.course.id, view.units);
  const sentences = useUnitSentences(view?.course.id ?? "", row?.unit.n, on);
  const line = sentences.data?.find(threeWords);
  const read = on && !!row && sentences.isSuccess;
  const [place, height] = usePlace(page, 94, read);
  const [linePlace, lineHeight] = usePlace(`${page}.line`, 38, read, !line);
  if (!on) return { waits: null, next: null };
  if (!view) return { waits: none ? null : <NextWaits height={height} />, next: null };
  // Without a sentence, or after a failure, the room stays unseen for this visit, so the button
  // does not move.
  const room = !line && lineHeight > 0;
  return {
    waits: null,
    next: row ? (
      // As high as the bars were, so the units under it stay where they are.
      <div className="cs-next" style={{ minHeight: height }}>
        <div ref={place}>
          <CourseNext
            view={view}
            row={row}
            line={
              line ? (
                <span ref={linePlace} lang="nl" style={{ display: "block" }}>
                  {line}
                </span>
              ) : room ? (
                <Skeleton
                  style={{
                    height: lineHeight,
                    ...(sentences.isPending ? {} : { visibility: "hidden" }),
                  }}
                />
              ) : undefined
            }
          />
        </div>
      </div>
    ) : null,
  };
}

/** What the button to the course's next unit says. Finished units come last, so then all are. */
export function UnitWayOn({ row }: { row: UnitRow }) {
  const title = <span dir="auto">{row.unit.title}</span>;
  return unitFinished(row) ? <span>Open {title} again</span> : <span>Continue with {title}</span>;
}

function CourseNext({
  view: { course, units },
  row,
  line,
}: {
  view: CourseView;
  row: UnitRow;
  line: ReactNode;
}) {
  const { unit, status } = row;
  return (
    <NextUp
      name={
        <>
          Unit {unit.n} of {units.length}, <span dir="auto">{unit.title}</span>
        </>
      }
      state={
        status.total > 0
          ? wordsKnown(status)
          : status.exercisesTotal > 0
            ? exercisesDone(status)
            : undefined
      }
      meter={status.total > 0 ? <Meter value={status.knownRatio * 100} /> : null}
      line={line}
      action={
        <Link
          to="/courses/$courseId/$unit"
          params={{ courseId: course.id, unit: String(unit.n) }}
          className="k-btn k-btn--primary k-btn--lg"
        >
          <UnitWayOn row={row} />
        </Link>
      }
    />
  );
}
