/** The route in demo mode, with the numbers of the mock: A1 reached, on the way to A2. */
import {
  READING_WORDS,
  STOPS,
  type GoalTimes,
  type StopGoals,
  type StopLevel,
  routeState,
  wordsGoal,
} from "@app/core";
import { practicableTopics } from "./grammarLevels.js";
import type { TodayDataServices } from "./todayTypes.js";
import type { RouteServices } from "./types.js";

/** How many words of the starter list each level has. */
const SIZES: Record<StopLevel, number> = { A1: 1000, A2: 1000, B1: 1500, B2: 1430 };
/** The topics mastered and the words read at A2. */
const AT_A2 = { topics: 9, words: 2350 };

/** The last 2 November before `now`, in the evening. */
function secondOfNovember(now: number): number {
  const year = new Date(now).getFullYear();
  const at = (y: number) => new Date(y, 10, 2, 19).getTime();
  return at(year) < now ? at(year) : at(year - 1);
}

/** The mock's other states of Your route, shown with `?route=` in a build for review. */
export type MockRouteState = "anki" | "b1" | "done" | "end" | "sheet" | "sheet-b2";

/** About how long the mock says each goal of A2 still takes; with words in Anki there are two. */
const times = (words: boolean): GoalTimes => ({
  words: words ? [2, 4] : null,
  grammar: [1, 2],
  reading: [1, 1],
  level: words ? [2, 4] : [1, 2],
});

export function createMockRoute(
  wait: () => Promise<void>,
  deps: {
    wordsGoal: TodayDataServices["wordsGoal"];
    first: boolean;
    shown?: MockRouteState | null;
    now?: () => number;
  },
): RouteServices {
  // "sheet" and "sheet-b2" are "done" and "end" on the first visit after it, until the page is loaded again.
  const shown = deps.shown === "sheet" ? "done" : deps.shown === "sheet-b2" ? "end" : deps.shown;
  let sheet = deps.shown?.startsWith("sheet") ?? false;
  const start: StopLevel = shown === "anki" ? "A2" : shown === "b1" ? "B1" : "A1";
  const place: StopLevel =
    shown === "b1" ? "B1" : shown === "end" ? "B2" : deps.first ? "A1" : "A2";
  /** The stops whose goals are done. */
  const full: readonly StopLevel[] =
    shown === "end"
      ? STOPS
      : shown === "done"
        ? ["A1", "A2"]
        : deps.first || start !== "A1"
          ? []
          : ["A1"];

  const route: RouteServices["route"] = async () => {
    await wait();
    const now = shown === "anki" ? null : await deps.wordsGoal();
    const goalsOf = (stop: StopLevel): StopGoals => {
      const done = full.includes(stop);
      const { parts, ...sum } = stop === place && now ? now : wordsGoal(stop, [], SIZES);
      const filled = (g: { have: number; need: number }) => (done ? { ...g, have: g.need } : g);
      const at = stop === "A2" && !deps.first ? AT_A2 : { topics: 0, words: 0 };
      return {
        stop,
        words: now && {
          ...filled({ have: sum.have, need: sum.need }),
          ...("started" in sum && { started: sum.started }),
          parts: parts.map((p) => ({ ...p, ...filled(p) })),
        },
        grammar: filled({ have: at.topics, need: practicableTopics(stop).length }),
        reading: filled({ have: at.words, need: READING_WORDS[stop] }),
        done,
      };
    };
    const goals = Object.fromEntries(STOPS.map((s) => [s, goalsOf(s)])) as Record<
      StopLevel,
      StopGoals
    >;
    const at = secondOfNovember((deps.now ?? Date.now)());
    const moves = STOPS.slice(STOPS.indexOf(start), STOPS.indexOf(place)).map((from, i) => ({
      from,
      to: STOPS[STOPS.indexOf(start) + i + 1]!,
      at,
    }));
    const reached = Object.fromEntries(full.map((stop) => [stop, at]));
    const state = routeState({ start, moves, goals, reached });
    // No time before 8 weeks of study, and none to a level that is reached.
    const timed = !deps.first && !full.includes(place) && shown !== "b1";
    return {
      state,
      current: goals[place],
      sheet: sheet ? place : null,
      listUsedUp: false,
      times: timed ? times(goals[place].words !== null) : null,
      timed,
    };
  };

  return {
    route,
    sheetDue: async (stop) => {
      await wait();
      return sheet && stop === place;
    },
    async sheetSeen() {
      sheet = false;
      await wait();
    },
    async moveOn(from) {
      await wait();
      throw new Error(`The route does not go on from ${from} yet`);
    },
  };
}
