/** What waits tomorrow. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayTomorrow(deps: TodayDataDeps): Pick<TodayDataServices, "tomorrowDue"> {
  void deps; // nothing to read yet
  return {
    tomorrowDue: async () => null,
  };
}
