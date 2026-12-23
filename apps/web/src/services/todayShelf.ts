/** The stories and news to read. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayShelf(deps: TodayDataDeps): Pick<TodayDataServices, "todayShelf"> {
  void deps; // nothing to read yet
  return {
    todayShelf: async () => [],
  };
}
