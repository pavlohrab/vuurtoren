/**
 * The route (spec S33 to S38b): the goals of each stop from the learner's words, grammar and
 * reading, how long these still take, where they are, and moving on. The first time a stop is seen
 * with its goals done is written down here.
 */
import {
  STOPS,
  type StopGoals,
  type StopLevel,
  leftStops,
  placeOf,
  routeState,
  stopGoals,
  studyDayStart,
  wordsGoal,
  wordsHere,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { practicableTopics } from "./grammarLevels.js";
import { routeTimes, studyForTimes } from "./routeTimes.js";
import { startStop } from "./startStop.js";
import { levelSizes } from "./todayGoal.js";
import { stopListUsedUp } from "./todayInput.js";
import type { TodayDataDeps } from "./todayTypes.js";
import type { RouteServices, RouteView } from "./types.js";

/** The grammar topics that count for the goal of a stop: those with exercises (S34). */
export const goalTopics = (level: StopLevel): string[] => practicableTopics(level);

export function createLiveRoute(
  deps: Pick<
    TodayDataDeps,
    "repo" | "lang" | "profile" | "starterWords" | "services" | "ready" | "synced" | "now"
  >,
): RouteServices {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;

  async function look(withTimes = false): Promise<RouteView> {
    // First: it waits until the tables have the whole log.
    const ready = (await deps.ready?.()) ?? true;
    const [lang, profile] = await Promise.all([deps.lang(), deps.profile()]);
    const here = wordsHere(profile);
    const { textsRead, wordRungs } = deps.services();
    const [moves, before, sheets, scores, texts, rungs, starter] = await Promise.all([
      repo.routeMoves(lang),
      repo.routeReached(lang),
      repo.routeSheetsSeen(lang),
      repo.topicScores(lang, clock()),
      textsRead(),
      here ? wordRungs() : null,
      deps.starterWords(),
    ]);
    const start = startStop(profile);
    const place = placeOf({ start, moves });
    const sizes = levelSizes(starter);
    const goals = Object.fromEntries(
      STOPS.map((stop) => [
        stop,
        stopGoals(stop, {
          words: rungs && wordsGoal(stop, rungs, sizes),
          topics: goalTopics(stop),
          scores,
          texts,
          place,
        }),
      ]),
    ) as Record<StopLevel, StopGoals>;

    // With words in Anki a stop is never reached (S36). A device that waits for its first sync
    // writes nothing: the event may be on its way.
    const reached = { ...before };
    if (here && ready) {
      const at = clock();
      const fresh = [...leftStops({ start, moves, reached: before }), place].filter(
        (stop) => goals[stop].done && before[stop] === undefined,
      );
      if (fresh.length > 0)
        await repo.appendAll(
          fresh.map((stop): AppEvent => ({ type: "RouteStopReached", lang, stop, at })),
        );
      for (const stop of fresh) reached[stop] = at;
    }

    const listUsedUp =
      place !== "B2" &&
      (here ? await stopListUsedUp(repo, lang, place, studyDayStart(clock())) : goals[place].done);
    const study = await studyForTimes(repo, lang, clock(), goals[place]);
    const times =
      withTimes &&
      study &&
      (await routeTimes({
        repo,
        lang,
        study,
        goals: goals[place],
        rungs,
        scores,
        texts,
      }));
    return {
      state: routeState({ start, moves, goals, reached }),
      current: goals[place],
      // A goal that opened again before the sheet was seen has to be done first.
      sheet:
        here && ready && goals[place].done && reached[place] !== undefined && !sheets.has(place)
          ? place
          : null,
      listUsedUp,
      timed: study !== null,
      // A level that was reached stays so, and there is no time to it when a goal drops.
      times: times ? { ...times, ...(reached[place] !== undefined ? { level: null } : {}) } : null,
    };
  }

  let turn: Promise<unknown> = Promise.resolve();
  /** One at a time, so that two screens at the same moment write one event. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work);
    turn = mine.catch(() => undefined);
    return mine;
  }

  return {
    route: ({ times } = {}) => inTurn(() => look(times)),
    sheetDue: async (stop) => {
      // The sync of the app's start can bring that another device showed it.
      await deps.synced?.(studyDayStart(clock()));
      return (await inTurn(() => look())).sheet === stop;
    },
    sheetSeen: (stop) =>
      inTurn(async () => {
        const lang = await deps.lang();
        if ((await repo.routeSheetsSeen(lang)).has(stop)) return;
        await repo.append({ type: "RouteStopSheetSeen", lang, stop, at: clock() });
      }),
    moveOn: (from) =>
      inTurn(async () => {
        const { state, listUsedUp } = await look();
        const at = STOPS.indexOf(from);
        // Moved on already, by a second tap or on another device.
        if (at < STOPS.indexOf(state.place)) return;
        const next = state.stops[at + 1];
        const here = state.stops[at]!;
        // The next stop may show as reached, from before a lower start level.
        const open = here.reachedAt !== null || here.goals.done;
        if (from !== state.place || !next || !(listUsedUp || open))
          throw new Error(`The route does not go on from ${from} yet`);
        const lang = await deps.lang();
        await repo.append({ type: "RouteMovedOn", lang, from, to: next.stop, at: clock() });
      }),
  };
}
