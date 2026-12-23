/** The week's postcard. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayPostcard(deps: TodayDataDeps): Pick<TodayDataServices, "weekPostcard"> {
  void deps; // nothing to read yet
  return {
    weekPostcard: async () => null,
  };
}
