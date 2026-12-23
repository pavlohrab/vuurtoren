/** The slips of words and grammar. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodaySlips(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "slips" | "startMoreWords"> {
  void deps; // nothing to read yet
  return {
    slips: async () => ({ met: null, mistakes: null, more: null, topics: [] }),
    startMoreWords: async () => [],
  };
}
