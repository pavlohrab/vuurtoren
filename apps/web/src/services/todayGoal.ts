/** The words goal (spec S33). Today, Words and Progress all read this one. */
import { starterBand, starterLevelOfRank } from "@app/anki";
import { type StopLevel, wordsGoal, wordsHere } from "@app/core";
import { startStop } from "./startStop.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayGoal(deps: TodayDataDeps): Pick<TodayDataServices, "wordsGoal"> {
  return {
    wordsGoal: async () => {
      const profile = await deps.profile();
      if (!wordsHere(profile)) return null;
      const [rows, starter] = await Promise.all([deps.services().wordRungs(), deps.starterWords()]);
      const sizes: Record<StopLevel, number> = { A1: 0, A2: 0, B1: 0, B2: 0 };
      for (const w of starter) sizes[starterBand(starterLevelOfRank(w.rank))]++;
      const stop = startStop(profile);
      return { stop, label: `Words for ${stop}`, ...wordsGoal(stop, rows, sizes) };
    },
  };
}
