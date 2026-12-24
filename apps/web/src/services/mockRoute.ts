/** The route in demo mode, with the numbers of the mock: A1 reached, on the way to A2. */
import {
  READING_WORDS,
  STOPS,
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

export function createMockRoute(
  wait: () => Promise<void>,
  deps: { wordsGoal: TodayDataServices["wordsGoal"]; first: boolean; now?: () => number },
): RouteServices {
  const place = deps.first ? "A1" : "A2";

  const route: RouteServices["route"] = async () => {
    await wait();
    const now = await deps.wordsGoal();
    const goalsOf = (stop: StopLevel): StopGoals => {
      const done = stop === "A1" && !deps.first;
      const { parts, ...sum } = stop === place && now ? now : wordsGoal(stop, [], SIZES);
      const full = (g: { have: number; need: number }) => (done ? { ...g, have: g.need } : g);
      const at = stop === "A2" && !deps.first ? AT_A2 : { topics: 0, words: 0 };
      return {
        stop,
        words: now && {
          ...full({ have: sum.have, need: sum.need }),
          ...("started" in sum && { started: sum.started }),
          parts: parts.map((p) => ({ ...p, ...full(p) })),
        },
        grammar: full({ have: at.topics, need: practicableTopics(stop).length }),
        reading: full({ have: at.words, need: READING_WORDS[stop] }),
        done,
      };
    };
    const goals = Object.fromEntries(STOPS.map((s) => [s, goalsOf(s)])) as Record<
      StopLevel,
      StopGoals
    >;
    const at = secondOfNovember((deps.now ?? Date.now)());
    const state = routeState({
      start: "A1",
      moves: deps.first ? [] : [{ from: "A1", to: "A2", at }],
      goals,
      reached: deps.first ? {} : { A1: at },
    });
    return { state, current: goals[place], sheet: null, listUsedUp: false, times: null };
  };

  return {
    route,
    sheetSeen: () => wait(),
    async moveOn(from) {
      await wait();
      throw new Error(`The route does not go on from ${from} yet`);
    },
  };
}
