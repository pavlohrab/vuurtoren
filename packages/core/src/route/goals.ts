/** The goals of each stop and where the learner is on the route (spec S33 to S38). */
import type { TopicScore } from "../practice/grammarScore.js";
import type { wordsGoal } from "../today/goal.js";
import type { StopLevel } from "../today/types.js";
import { type TextRead, wordsRead } from "./reading.js";
import {
  type GoalCount,
  type RouteState,
  STOPS,
  type StopGoals,
  type StopStatus,
} from "./types.js";

/** The lighthouse of each stop. */
export const STOP_NAMES: Record<StopLevel, string> = {
  A1: "Westkapelle",
  A2: "Scheveningen",
  B1: "Egmond aan Zee",
  B2: "Terschelling",
};

/** The reading goal of each stop, in words read. */
export const READING_WORDS: Record<StopLevel, number> = {
  A1: 2000,
  A2: 5000,
  B1: 10000,
  B2: 20000,
};

/** A goal that asks for nothing is not full: its topics or its word list are missing. */
const isFull = (g: GoalCount) => g.need > 0 && g.have >= g.need;

/**
 * How far the learner is with the goals of a stop. `words` is its words goal, or null with words in
 * Anki. `topics` are the grammar topics that count for it, and `place` is where the learner is.
 */
export function stopGoals(
  stop: StopLevel,
  input: {
    words: ReturnType<typeof wordsGoal> | null;
    topics: readonly string[];
    scores: Readonly<Record<string, TopicScore>>;
    texts: readonly TextRead[];
    place: StopLevel;
  },
): StopGoals {
  const { words, topics, scores, texts, place } = input;
  const grammar = {
    have: topics.filter((t) => scores[t]?.state === "mastered").length,
    need: topics.length,
  };
  const need = READING_WORDS[stop];
  const reading = { have: Math.min(wordsRead(texts, stop, place), need), need };
  const done = [...(words ? [words, ...words.parts] : []), grammar, reading].every(isFull);
  return { stop, words, grammar, reading, done };
}

/**
 * The route. The learner is at the highest stop they started at or moved to, so it never goes back.
 * `reached` has the first time each stop was seen with its goals done.
 */
export function routeState(input: {
  start: StopLevel;
  moves: readonly { to: StopLevel; at: number }[];
  goals: Record<StopLevel, StopGoals>;
  reached: Partial<Record<StopLevel, number>>;
}): RouteState {
  const { start, moves, goals, reached } = input;
  const from = STOPS.indexOf(start);
  const at = Math.max(from, ...moves.map((m) => STOPS.indexOf(m.to)));

  const statusOf = (i: number): StopStatus => {
    if (i < from) return "skipped";
    if (i < at) return reached[STOPS[i]!] === undefined ? "left" : "reached";
    if (i === at) return "current";
    // With words in Anki a stop is never reached, and its goals open the next one all the same.
    const before = STOPS[i - 1]!;
    return reached[before] !== undefined || goals[before].done ? "open" : "later";
  };

  return {
    place: STOPS[at]!,
    start,
    stops: STOPS.map((stop, i) => ({
      stop,
      status: statusOf(i),
      reachedAt: reached[stop] ?? null,
      goals: goals[stop],
    })),
  };
}
