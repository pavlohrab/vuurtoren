/** The unit of a course that was open last on this device, so Continue goes back to it. */
import type { UnitRow } from "../../services/courseTypes.js";
import { readLocal, writeLocal } from "../../storage/local.js";

const key = (courseId: string) => `vuurtoren.courseUnit.${courseId}`;

const LAST_COURSE = "vuurtoren.lastCourse";

export function rememberUnit(courseId: string, n: number): void {
  writeLocal(key(courseId), String(n));
  writeLocal(LAST_COURSE, courseId);
}

/** The course whose unit was open last on this device, or the first one. */
export function courseToContinue<T extends { course: { id: string } }>(
  courses: readonly T[],
): T | undefined {
  const last = readLocal(LAST_COURSE);
  return courses.find((c) => c.course.id === last) ?? courses[0];
}

/** For a saved outline whose units are other ones: the number would open another unit. */
export function forgetUnit(courseId: string): void {
  writeLocal(key(courseId), null);
}

const hasWork = ({ status: s }: UnitRow) =>
  s.exercisesDone < s.exercisesTotal || (s.total > 0 && s.knownRatio < 1);

/** All its words known and all its exercises done. A unit with neither is never finished. */
export const unitFinished = (r: UnitRow): boolean =>
  !hasWork(r) && (r.status.total > 0 || r.status.exercisesTotal > 0);

/**
 * The unit open last, unless it is finished and another has work. Without one the first theme unit
 * with work left, then any unit with work, then the first unit.
 */
export function unitToContinue(courseId: string, units: readonly UnitRow[]): UnitRow | undefined {
  const n = Number(readLocal(key(courseId)) ?? NaN);
  const last = units.find((r) => r.unit.n === n);
  if (last && !unitFinished(last)) return last;
  return (
    units.find((r) => r.unit.kind === "theme" && hasWork(r)) ??
    units.find(hasWork) ??
    last ??
    units[0]
  );
}
