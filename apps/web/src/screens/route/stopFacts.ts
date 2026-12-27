/** What a stop of the route says of itself, the same on a phone and on a computer. */
import { routeTimeText, STOPS, type GoalTimes, type StopLevel } from "@app/core";
import type { RouteView } from "../../services/types.js";
import { goesOnFrom, routeReached } from "../../shell/routeGoals.js";

/** "2 November", with the year when it is not this one. */
function day(at: number): string {
  const d = new Date(at);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}

export type StopFacts = RouteView["state"]["stops"][number] & {
  /** The learner is on the way here. */
  here: boolean;
  anki: boolean;
  line: string | null;
  /** How long each goal still takes; only at the place, and not when it is done. */
  times: GoalTimes | null;
  /** The line about the times. */
  note: string | null;
  /** The next level when the way on to it is offered here. */
  onTo: StopLevel | null;
};

/** `asking` is the level whose question to go on is open: it keeps its link, whatever a sync brings. */
export function factsOf(route: RouteView, asking: StopLevel | null): StopFacts[] {
  const { state } = route;
  const reached = routeReached(state);
  const goesOn = goesOnFrom(route);
  return state.stops.map((s, i) => {
    const { stop, status, reachedAt, goals } = s;
    const current = status === "current";
    const done = current && (reachedAt !== null || goals.done);
    const anki = goals.words === null;
    const line =
      status === "skipped"
        ? "You started at a higher level."
        : status === "left"
          ? null
          : status === "open"
            ? "It is open to you now."
            : status === "later"
              ? `It comes after ${STOPS[i - 1]}.`
              : reachedAt !== null
                ? `You reached it on ${day(reachedAt)}.`
                : "You are on your way here.";
    const times = current && !done ? route.times : null;
    const level = times?.level && times.level[1] > 0 ? times.level : null;
    const some = times && [times.words, times.grammar, times.reading].some((t) => t && t[1] > 0);
    return {
      ...s,
      here: current && !reached,
      anki,
      line,
      times,
      // With words in Anki there is no time for the level to put in words.
      note: level && !anki ? routeTimeText(stop, level) : some ? "This is an estimate." : null,
      onTo: asking === stop || goesOn === stop ? (STOPS[i + 1] ?? null) : null,
    };
  });
}
