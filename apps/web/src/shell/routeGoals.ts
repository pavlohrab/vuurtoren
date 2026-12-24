/** The route's stops and goals as Today and Progress draw them. */
import { STOPS, type StopGoals } from "@app/core";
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
