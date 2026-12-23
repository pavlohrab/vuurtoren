/** The weather on the lighthouse, for Today's page and for the lighthouse on it. */
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useServices } from "../../services/context.js";
import type { AppServices } from "../../services/types.js";
import type { Weather } from "../../services/todayTypes.js";

const weatherQuery = (services: AppServices) => ({
  queryKey: ["weather"],
  queryFn: () => services.weather(),
});

/** The longest that a card waits for the weather, ms. */
const WAIT_MS = 400;

/**
 * Today's own question about the weather, asked again on every visit. `waiting` is true until it is
 * answered or WAIT_MS after the day was read, for a card that may have to say "lit again".
 */
export function useWeatherToday(dayRead: boolean) {
  const services = useServices();
  const { data, isFetchedAfterMount, isError } = useQuery({
    ...weatherQuery(services),
    refetchOnMount: "always",
  });
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!dayRead) return;
    const timer = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [dayRead]);
  // Without weather, or lit already, there is no lamp that can have come on since.
  const mayLight = data === undefined || (data !== null && !data.lit);
  const waiting = mayLight && !isFetchedAfterMount && !isError && !waited;
  return { weather: data ?? null, waiting };
}

/** The weather that the page drew last. */
const LAST = new WeakMap<QueryClient, Weather | null>();
/** How long the lighthouse stands as it was before a layer goes, ms. */
const BEFORE_MS = 150;

/**
 * The weather to draw, and as it is `now`. A lighthouse that comes back repaired stands for a
 * moment as it was seen last, so that the layer is seen to go. `on` is false where none is drawn.
 */
export function useWeather(on: boolean): { weather: Weather | null; now: Weather | null } {
  const services = useServices();
  const qc = useQueryClient();
  const query = useQuery({ ...weatherQuery(services), refetchOnMount: false });
  const now = (on && query.data) || null;
  const [before, setBefore] = useState(() => (on && LAST.get(qc)) || null);
  useEffect(() => {
    if (on) LAST.set(qc, now);
  }, [on, qc, now]);
  useEffect(() => {
    const timer = setTimeout(() => setBefore(null), BEFORE_MS);
    return () => clearTimeout(timer);
  }, []);
  return { weather: now && before?.days === now.days ? before : now, now };
}
