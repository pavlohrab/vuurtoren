/** The words goal (spec S33). Today, Words and Progress all read this one. */
import { type StarterWord, starterBand, starterLevelOfRank } from "@app/anki";
import { type StopLevel, wordsGoal, wordsHere } from "@app/core";
import { routePlace } from "./routePlace.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** How many words of the starter list each level has. */
export function levelSizes(starter: readonly StarterWord[]): Record<StopLevel, number> {
  const sizes: Record<StopLevel, number> = { A1: 0, A2: 0, B1: 0, B2: 0 };
  for (const w of starter) sizes[starterBand(starterLevelOfRank(w.rank))]++;
  return sizes;
}

export function createTodayGoal(deps: TodayDataDeps): Pick<TodayDataServices, "wordsGoal"> {
  return {
    wordsGoal: async () => {
      const profile = await deps.profile();
      if (!wordsHere(profile)) return null;
      const [rows, starter, stop] = await Promise.all([
        deps.services().wordRungs(),
        deps.starterWords(),
        deps.lang().then((lang) => routePlace(deps.repo, lang, profile)),
      ]);
      return { stop, label: `Words for ${stop}`, ...wordsGoal(stop, rows, levelSizes(starter)) };
    },
  };
}
