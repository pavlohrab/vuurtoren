/** Where the learner starts on the route (spec S39): the band of `starterFrom` in the profile. */
import {
  type StarterWord,
  STARTER_LEVELS,
  starterBand,
  starterKey,
  starterLevelOfRank,
} from "@app/anki";
import type { LanguageProfile, LearnerModel, StopLevel } from "@app/core";

const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];
/** A level with this share of its words known is behind the learner. */
const LEVEL_KNOWN = 0.8;

/** The stop the learner starts at; A1 when the profile names no level. */
export const startStop = (profile: Pick<LanguageProfile, "starterFrom">): StopLevel =>
  starterBand(profile.starterFrom ?? 1);

/** The level the stories start at, or null when the profile names none. */
export const storyStart = (
  profile: Pick<LanguageProfile, "starterFrom"> | null | undefined,
): StopLevel | null => (profile?.starterFrom === undefined ? null : startStop(profile));

/** The starter level (1-based) that a stop begins with. */
export function firstLevelOf(stop: StopLevel): number {
  for (let level = 1; level < STARTER_LEVELS; level++)
    if (starterBand(level) === stop) return level;
  return STARTER_LEVELS;
}

/** The first stop where fewer than 80% of the words are known. */
export const foundStart = (model: { knownShare(level: StopLevel): number }): StopLevel =>
  STOPS.find((s) => model.knownShare(s) < LEVEL_KNOWN) ?? "B2";

/** The share of each level's starter words that the learner knows. */
export function knownShares(
  words: readonly StarterWord[],
  model: LearnerModel,
): (level: StopLevel) => number {
  const count = new Map(STOPS.map((s) => [s, { known: 0, all: 0 }]));
  for (const w of words) {
    const c = count.get(starterBand(starterLevelOfRank(w.rank)))!;
    c.all++;
    if (model.get(starterKey(w))?.state === "known") c.known++;
  }
  return (level) => {
    const { known, all } = count.get(level)!;
    return all ? known / all : 0;
  };
}
