/** The postcard about last week: on the first Today of a new week, once on each device (S56). */
import { type DayMark, mondayFirst, studyDayStart } from "@app/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useServices } from "../../services/context.js";
import type { Postcard, Weather } from "../../services/todayTypes.js";
import { addDays, daysBetween } from "../../services/todayDays.js";
import { readLocal, writeLocal } from "../../storage/local.js";

/** The Monday of the last week whose card this device showed, or closed. */
const SEEN = "vuurtoren.postcard";

/** How long the lesson's card waits for the postcard, ms. A later one is for the next open. */
const WAIT_MS = 400;

export interface LastWeek {
  card: Postcard;
  marks: Record<number, DayMark>;
}

/** The week whose card is open. It stands until it is closed or the app is opened anew. */
let open: string | null = null;
export const postcardClosed = (): void => void (open = null);
/** The card was not there before: it comes in. */
export const isFirstTime = (week: string): boolean => open !== week;
/** The card stands, so this device does not show it at another open. */
export function postcardShown(week: string): void {
  open = week;
  writeLocal(SEEN, week);
}

/** The study day on which last week began. */
function lastMonday(now: number): number {
  const today = studyDayStart(now);
  return addDays(today, -mondayFirst(new Date(today).getDay()) - 7);
}
const nameOf = (monday: number) => new Date(monday).toLocaleDateString("sv");

/**
 * `known` is false for as long as the page should wait. A week without practice has no card, and
 * the note about the weather goes first: the card then waits for another open.
 */
export function useWeekPostcard(
  dayRead: boolean,
  weather: { weather: Weather | null; settled: boolean },
): { known: boolean; lastWeek: LastWeek | null; week: string } {
  const services = useServices();
  const [monday] = useState(() => lastMonday(Date.now()));
  const week = nameOf(monday);
  const [due] = useState(() => open === week || readLocal(SEEN) !== week);
  const query = useQuery({
    queryKey: ["postcard", week],
    queryFn: async (): Promise<LastWeek | null> => {
      const card = await services.weekPostcard(monday);
      if (!card) return null;
      const days = daysBetween(monday, studyDayStart(Date.now())) + 1;
      return { card, marks: (await services.todayHistory(days)).marks };
    },
    enabled: due && dayRead,
  });
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!due || !dayRead) return;
    const timer = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [due, dayRead]);
  // The weather is asked again on every visit. Without a card, or with one that stands already,
  // there is nothing to wait for, and the page does not go back to its bars.
  const ready =
    (query.isFetched || query.isError) && (weather.settled || !query.data || open === week);
  const note = !!weather.weather?.note && !weather.weather.lit;
  return {
    // Before the day is read its own bars stand, and without a level there is nothing to ask.
    known: !due || !dayRead || waited || ready,
    lastWeek: due && ready && !note ? (query.data ?? null) : null,
    week,
  };
}
