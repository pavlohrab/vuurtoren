/** The weather on the lighthouse. */
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayWeather(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "weather" | "weatherNoteSeen"> {
  void deps; // nothing to read yet
  return {
    weather: async () => null,
    weatherNoteSeen: async () => {},
  };
}
