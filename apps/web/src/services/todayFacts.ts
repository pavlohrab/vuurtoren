/** The small facts that decide what Today shows. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayFacts(
  deps: TodayDataDeps,
): Pick<
  TodayDataServices,
  | "todayFirst"
  | "savedWaiting"
  | "lastPart"
  | "commonWordsAgain"
  | "firstWeek"
  | "storyEnd"
  | "storyEndSeen"
> {
  void deps; // nothing to read yet
  return {
    todayFirst: async () => "lesson",
    savedWaiting: async () => null,
    lastPart: async () => null,
    commonWordsAgain: async () => false,
    firstWeek: async () => false,
    storyEnd: async () => ({ knows90: false, levelLine: false }),
    storyEndSeen: async () => {},
  };
}
