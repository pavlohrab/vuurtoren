/** The unit of a course that was open last on this device, so Continue goes back to it. */
import type { UnitRow } from "../../services/courseTypes.js";
import { readLocal, writeLocal } from "../../storage/local.js";

const key = (courseId: string) => `vuurtoren.courseUnit.${courseId}`;

export function rememberUnit(courseId: string, n: number): void {
  writeLocal(key(courseId), String(n));
}

/** The unit open last; before that the first theme unit with work left, if any. */
export function unitToContinue(courseId: string, units: readonly UnitRow[]): UnitRow | undefined {
  const last = Number(readLocal(key(courseId)) ?? NaN);
  return (
    units.find((r) => r.unit.n === last) ??
    units.find(
      (r) =>
        r.unit.kind === "theme" &&
        (r.status.exercisesDone < r.status.exercisesTotal ||
          (r.status.total > 0 && r.status.knownRatio < 1)),
    )
  );
}
