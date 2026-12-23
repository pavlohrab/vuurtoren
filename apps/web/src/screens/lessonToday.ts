import { studyDayStart } from "@app/core";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";

/** Lessons finished today on this device. */
const TODAY_KEY = "vuurtoren.practice.today";

const today = () => new Date(studyDayStart(Date.now())).toDateString();

export function readToday(): number {
  const r = readLocalJSON(TODAY_KEY) as { day?: string; n?: number } | null;
  return r?.day === today() && typeof r.n === "number" ? r.n : 0;
}

/** A lesson was finished: count it for today. */
export function countLessonToday(): void {
  writeLocalJSON(TODAY_KEY, { day: today(), n: readToday() + 1 });
}

/** When a lesson ended in this tab, until Today has shown it. A reload forgets it. */
let finishedAt: number | null = null;

/** A lesson went to its end. One that was left does not come here. */
export function lessonFinished(): void {
  finishedAt = Date.now();
}
export const lessonFinishedAt = (): number | null => finishedAt;
export function forgetFinished(): void {
  finishedAt = null;
}
