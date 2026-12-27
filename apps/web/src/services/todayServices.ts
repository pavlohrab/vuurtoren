/** Today's data, from one file per service. `minutesNotice` answers in liveSettings.ts. */
import { createTodayDays } from "./todayDays.js";
import { createTodayEnds } from "./todayEnds.js";
import { createTodayFacts } from "./todayFacts.js";
import { createTodayGoal } from "./todayGoal.js";
import { createTodayMore } from "./todayMore.js";
import { createTodayPostcard } from "./todayPostcard.js";
import { createTodayShelf } from "./todayShelf.js";
import { createTodaySlips } from "./todaySlips.js";
import { createTodayTomorrow } from "./todayTomorrow.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";
import { createTodayWeather } from "./todayWeather.js";

export function createTodayServices(
  deps: TodayDataDeps,
): Omit<TodayDataServices, "minutesNotice" | "minutesNoticeSeen" | "moreNewCards" | "metCards"> {
  return {
    ...createTodayDays(deps),
    ...createTodayPostcard(deps),
    ...createTodayTomorrow(deps),
    ...createTodayGoal(deps),
    ...createTodayShelf(deps),
    ...createTodayWeather(deps),
    ...createTodayEnds(deps),
    ...createTodayFacts(deps),
    ...createTodaySlips(deps),
    ...createTodayMore(deps),
  };
}
