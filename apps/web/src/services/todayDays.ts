/** The texts read and the days that counted. */
import { LESSON_SIZE, studyDayStart } from "@app/core";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayDays(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "textsRead" | "finishedTexts" | "todayHistory" | "todayCounts"> {
  const clock = deps.now ?? Date.now;
  return {
    textsRead: async () => [],
    finishedTexts: async () => [],
    async todayHistory() {
      const month = new Date(studyDayStart(clock())).getMonth();
      return { marks: {}, display: { kind: "month", days: 0, month } };
    },
    todayCounts: async () => ({ counts: false, answers: 0, size: LESSON_SIZE }),
  };
}
