/** The words goal. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayGoal(deps: TodayDataDeps): Pick<TodayDataServices, "wordsGoal"> {
  void deps; // nothing to read yet
  return {
    wordsGoal: async () => null,
  };
}
