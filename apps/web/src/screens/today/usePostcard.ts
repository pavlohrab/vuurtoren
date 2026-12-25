/** The postcard about last week: on the first Today of a new week, once on each device (S56). */
import { type DayMark, mondayFirst, studyDayStart } from "@app/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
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
  unset: boolean,
  weather: { weather: Weather | null; settled: boolean },
): { known: boolean; lastWeek: LastWeek | null; week: string } {
  const services = useServices();
  const queries = useQueryClient();
  const [monday, setMonday] = useState(() => lastMonday(Date.now()));
  const week = nameOf(monday);
  const due = useMemo(() => open === week || readLocal(SEEN) !== week, [week]);
  const asked = useCallback(
    (of: number) => ({
      queryKey: ["postcard", nameOf(of)],
      queryFn: async (): Promise<LastWeek | null> => {
        const card = await services.weekPostcard(of);
        if (!card) return null;
        const days = daysBetween(of, studyDayStart(Date.now())) + 1;
        return { card, marks: (await services.todayHistory(days)).marks };
      },
      // It is for the whole week: a lesson does not throw it away.
      gcTime: Infinity,
    }),
    [services],
  );
  // Asked as the page opens, so that the time of reading the day counts for the card too.
  const query = useQuery({ ...asked(monday), enabled: due && !unset });
  // An app that stood open over Monday has last week's card when the person comes back to it. An
  // answer that is slow, or that a finger is ahead of, waits for the next visit.
  useEffect(() => {
    const listening = new AbortController();
    const back = () => {
      const next = lastMonday(Date.now());
      if (document.visibilityState !== "visible" || next === monday || unset) return;
      const begun = Date.now();
      let pressed = false;
      addEventListener("pointerdown", () => (pressed = true), {
        capture: true,
        signal: listening.signal,
      });
      void queries.fetchQuery(asked(next)).then(
        () => {
          if (!listening.signal.aborted && !pressed && Date.now() - begun <= WAIT_MS)
            setMonday(next);
        },
        () => undefined,
      );
    };
    document.addEventListener("visibilitychange", back, { signal: listening.signal });
    return () => listening.abort();
  }, [monday, unset, queries, asked]);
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
    // Without a level there is nothing to ask. A day that is read slowly is waited for too.
    known: !due || unset || waited || ready,
    lastWeek: due && ready && !note ? (query.data ?? null) : null,
    week,
  };
}
