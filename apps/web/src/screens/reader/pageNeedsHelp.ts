import { pageBudget } from "@app/core";

/**
 * The page has more new words than the learner's "words to learn per page", scaled to the
 * page's length as the planner does. Auto means the learner's own staircase budget.
 */
export function pageNeedsHelp(
  newWords: number,
  setting: "auto" | number,
  staircaseBudget: number,
  pageWords: number,
): boolean {
  return newWords > pageBudget(setting === "auto" ? staircaseBudget : setting, pageWords);
}
