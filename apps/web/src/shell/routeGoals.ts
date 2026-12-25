/** The route's stops and goals as Today and Progress draw them. */
import { type RouteState, STOPS, type StopGoals, type StopLevel } from "@app/core";
import type { Goal, StopLook } from "@app/ui";
import type { RouteView } from "../services/types.js";

export function stopsOf({ state }: RouteView) {
  const here = STOPS.indexOf(state.place);
  // From a reached place the way goes on to the first stop after it that is not reached.
  const next = state.stops.findIndex((s, i) => i >= here && s.reachedAt === null);
  return state.stops.map(({ stop, reachedAt }, i) => ({
    stop,
    look: (reachedAt !== null
      ? "lit"
      : i === next
        ? "next"
        : i < here
          ? "past"
          : "later") as StopLook,
  }));
}

/** The goals in the order they are shown; with words in Anki there is no words goal (197). */
export function goalsOf({ stop, words, grammar, reading }: StopGoals): Goal[] {
  return [
    ...(words
      ? [
          {
            key: "words" as const,
            name: `Words for ${stop}`,
            have: words.have,
            need: words.need,
            started: words.started,
            unit: "",
          },
        ]
      : []),
    { key: "Grammar", name: "Grammar", ...grammar, started: undefined, unit: " topics" },
    { key: "Reading", name: "Reading", ...reading, started: undefined, unit: " words" },
  ];
}

/**
 * How far the learner is from the last lit stop to the next, 0 to 1: the goals together. At a
 * reached place the way to the next one has not begun.
 */
export function atOf({ state, current }: RouteView): number {
  if (state.stops[STOPS.indexOf(state.place)]!.reachedAt !== null) return 0;
  const goals = goalsOf(current);
  return (
    goals.reduce((sum, g) => sum + (g.need ? Math.min(1, g.have / g.need) : 0), 0) / goals.length
  );
}

/** The route is at its end: B2 is reached. */
export const routeReached = (state: RouteState): boolean =>
  state.place === "B2" && state.stops.at(-1)!.reachedAt !== null;

/**
 * The place when the way on to the next level is offered there, else null: its word list is used
 * up, or its goals are done, now or when it was reached.
 */
export function goesOnFrom({ state, listUsedUp }: RouteView): StopLevel | null {
  const { stop, reachedAt, goals } = state.stops[STOPS.indexOf(state.place)]!;
  return stop !== STOPS.at(-1) && (listUsedUp || goals.done || reachedAt !== null) ? stop : null;
}
