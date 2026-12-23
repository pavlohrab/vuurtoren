/** Where the learner is on the route, for what needs no goals (spec S38). */
import {
  type LanguageProfile,
  STOPS,
  type StopLevel,
  leftStops as stopsLeft,
  placeOf,
} from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { startStop } from "./startStop.js";

type Start = Pick<LanguageProfile, "starterFrom">;

/** The stop where the learner is now. */
export async function routePlace(
  repo: VuurtorenRepository,
  lang: string,
  profile: Start,
): Promise<StopLevel> {
  return placeOf({ start: startStop(profile), moves: await repo.routeMoves(lang) });
}

/**
 * The stop a list of the day should have. It keeps the one it was made with when that lies between
 * the place at the start of its day and the place now, so moves of its day leave it (S6). A new
 * start level and a move from before the day change it.
 */
export async function stopOfList(
  repo: VuurtorenRepository,
  lang: string,
  profile: Start,
  list: { day: number; stop: StopLevel },
): Promise<StopLevel> {
  const start = startStop(profile);
  const moves = await repo.routeMoves(lang);
  const before = placeOf({ start, moves: moves.filter((m) => m.at < list.day) });
  const at = STOPS.indexOf(list.stop);
  const kept = at >= STOPS.indexOf(before) && at <= STOPS.indexOf(placeOf({ start, moves }));
  return kept ? list.stop : before;
}

/** The stops below `stop` that the learner left before their goals were done. */
export async function leftStops(
  repo: VuurtorenRepository,
  lang: string,
  stop: StopLevel,
): Promise<StopLevel[]> {
  if (stop === STOPS[0]) return [];
  const moves = await repo.routeMoves(lang);
  if (moves.length === 0) return [];
  const [profile, reached] = await Promise.all([
    repo.languageProfile(lang),
    repo.routeReached(lang),
  ]);
  return stopsLeft({ start: startStop(profile ?? {}), moves, reached }).filter(
    (s) => STOPS.indexOf(s) < STOPS.indexOf(stop),
  );
}
