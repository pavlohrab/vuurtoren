/** The route's stops and goals as Today and Progress draw them. */
import { type RouteState, STOPS, type StopGoals } from "@app/core";
import type { StopLook } from "@app/ui";
import type { RouteView } from "../services/types.js";

export function stopsOf({ state }: RouteView) {
  const here = STOPS.indexOf(state.place);
  return state.stops.map(({ stop, reachedAt }, i) => ({
    stop,
    look: (i === here
      ? "next"
      : reachedAt !== null
        ? "lit"
        : i < here
          ? "past"
          : "later") as StopLook,
  }));
}

/** The goals in the order they are shown; with words in Anki there is no words goal (197). */
export function goalsOf({ stop, words, grammar, reading }: StopGoals) {
  return [
    ...(words ? [{ key: "words", name: `Words for ${stop}`, ...words, unit: "" }] : []),
    { key: "Grammar", name: "Grammar", ...grammar, started: undefined, unit: " topics" },
    { key: "Reading", name: "Reading", ...reading, started: undefined, unit: " words" },
  ];
}

/** How far the learner is from the last stop to the next, 0 to 1: the goals together. */
export function atOf(current: StopGoals): number {
  const goals = goalsOf(current);
  return (
    goals.reduce((sum, g) => sum + (g.need ? Math.min(1, g.have / g.need) : 0), 0) / goals.length
  );
}

/** The route is at its end: B2 is reached. */
export const routeReached = (state: RouteState): boolean =>
  state.place === "B2" && state.stops.at(-1)!.reachedAt !== null;
