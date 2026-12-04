import { DEFAULT_PLANNER } from "@app/core";

/** The page has more new words than the learner's "words to learn per page" (Auto: the default). */
export function pageNeedsHelp(newWords: number, setting: "auto" | number): boolean {
  return newWords > (setting === "auto" ? DEFAULT_PLANNER.newWordBudget : setting);
}
