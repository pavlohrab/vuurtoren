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

/** The unit open last; before that the first theme unit with work left, or the first unit. */
export function unitToContinue(courseId: string, units: readonly UnitRow[]): UnitRow | undefined {
  const last = Number(readLocal(key(courseId)) ?? NaN);
  return (
    units.find((r) => r.unit.n === last) ??
    units.find(
      (r) =>
        r.unit.kind === "theme" &&
        (r.status.exercisesDone < r.status.exercisesTotal ||
          (r.status.total > 0 && r.status.knownRatio < 1)),
    ) ??
    units[0]
  );
}
