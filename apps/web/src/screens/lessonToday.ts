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
