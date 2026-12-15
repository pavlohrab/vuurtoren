import { pageBudget } from "@app/core";

/**
 * The page has more new words than the learner's "New words to learn per 150 words". A long page
 * scales the budget up as the planner does; a short page never lowers it. Auto means the learner's
 * own staircase budget.
 */
export function pageNeedsHelp(
  newWords: number,
  setting: "auto" | number,
  staircaseBudget: number,
  pageWords: number,
): boolean {
  const budget = setting === "auto" ? staircaseBudget : setting;
  return newWords > Math.max(budget, pageBudget(budget, pageWords));
}
