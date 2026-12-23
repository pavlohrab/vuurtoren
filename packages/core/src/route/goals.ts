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

/** Where the learner started, the moves on, and the first time each stop was seen done. */
export interface RouteSteps {
  start: StopLevel;
  moves: readonly { from: StopLevel; to: StopLevel; at: number }[];
  reached: Partial<Record<StopLevel, number>>;
}

/**
 * The stop where the learner is: the highest one they started at or moved to, so a move never takes
 * it back. Before the first move a lower start level does.
 */
export function placeOf({ start, moves }: Pick<RouteSteps, "start" | "moves">): StopLevel {
  return STOPS[Math.max(...[start, ...moves.map((m) => m.to)].map((s) => STOPS.indexOf(s)))]!;
}

/**
 * What a stop behind the learner is. A stop they reached or moved on from stays so when the start
 * level goes up later.
 */
function behind(stop: StopLevel, { start, moves, reached }: RouteSteps) {
  if (reached[stop] !== undefined) return "reached";
  const passed = STOPS.indexOf(stop) >= STOPS.indexOf(start) || moves.some((m) => m.from === stop);
  return passed ? "left" : "skipped";
}

/** The stops the learner moved on from before their goals were done, the first one first. */
export function leftStops(steps: RouteSteps): StopLevel[] {
  return STOPS.slice(0, STOPS.indexOf(placeOf(steps))).filter((s) => behind(s, steps) === "left");
}

/** The route: every stop, what it is to the learner, and its goals. */
export function routeState(
  input: RouteSteps & { goals: Record<StopLevel, StopGoals> },
): RouteState {
  const { start, goals, reached } = input;
  const place = placeOf(input);
  const at = STOPS.indexOf(place);

  const statusOf = (stop: StopLevel, i: number): StopStatus => {
    if (i < at) return behind(stop, input);
    if (i === at) return "current";
    if (reached[stop] !== undefined) return "reached";
    if (i > at + 1) return "later";
    // With words in Anki a stop is never reached, and its goals open the next one all the same.
    return reached[place] !== undefined || goals[place].done ? "open" : "later";
  };

  return {
    place,
    start,
    stops: STOPS.map((stop, i) => ({
      stop,
      status: statusOf(stop, i),
      reachedAt: reached[stop] ?? null,
      goals: goals[stop],
    })),
  };
}
