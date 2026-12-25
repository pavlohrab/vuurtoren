/** The unit to go on with, on the sheet of Courses and of a course on a computer. */
import { Link } from "@tanstack/react-router";
import type { ReactNode, RefObject } from "react";
import { Meter, NextUp } from "@app/ui";
import type { CourseView } from "../../services/courseTypes.js";
import { NextWaits } from "../practice/PracticeNext.js";
import { usePlace } from "../practice/usePlace.js";
import { unitToContinue } from "./lastUnit.js";
import { useUnitSentences } from "./unitLine.js";

/**
 * Its Dutch line, and the bars that keep its room until all of it is there. `on` is false on a
 * phone, which has no sheet. `none`: there is nothing to wait for.
 */
export function useCourseNext(
  page: "courses" | "course",
  view: CourseView | undefined,
  on: boolean,
  none = false,
): { line: string | undefined; waits: ReactNode; place: RefObject<HTMLDivElement | null> } {
  const next = view && unitToContinue(view.course.id, view.units);
  const sentences = useUnitSentences(view?.course.id ?? "", next?.unit.n, on);
  const waiting = on && !none && (!view || (!!next && sentences.isPending));
  const [place, height] = usePlace(page, 94, on && !!next && !waiting);
  return {
    line: sentences.data?.[0],
    waits: waiting ? <NextWaits height={height} /> : null,
    place,
  };
}

export function CourseNext({
  view: { course, units },
  line,
  place,
}: {
  view: CourseView;
  line: string | undefined;
  place: RefObject<HTMLDivElement | null>;
}) {
  const next = unitToContinue(course.id, units);
  if (!next) return null;
  const { unit, status } = next;
  return (
    <div ref={place}>
      <NextUp
        name={
          <>
            Unit {unit.n} of {units.length}, <span dir="auto">{unit.title}</span>
          </>
        }
        state={
          status.total > 0
            ? `${status.known} of ${status.total} words known`
            : status.exercisesTotal > 0
              ? `${status.exercisesDone} of ${status.exercisesTotal} exercises done`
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
            <span>
              Continue with <span dir="auto">{unit.title}</span>
            </span>
          </Link>
        }
      />
    </div>
  );
}
