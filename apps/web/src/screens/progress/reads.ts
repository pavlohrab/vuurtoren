/** What the sections of Progress ask, and how their numbers move. */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";

/** Every word with the rung it counts at, asked in one way by the sections of Progress. */
export function useWordRungs() {
  const services = useServices();
  return useQuery({ queryKey: ["wordRungs"], queryFn: () => services.wordRungs() });
}

/**
 * Whether counts may roll: not those the page opens with, also when they are read again for it,
 * only what comes after them (a sync while the page is open).
 */
export function useRoll(fetchedAfterMount: boolean): boolean {
  const { movement } = useFeel();
  const [roll, setRoll] = useState(false);
  useEffect(() => {
    if (!fetchedAfterMount) return;
    const frame = requestAnimationFrame(() => setRoll(true));
    return () => cancelAnimationFrame(frame);
  }, [fetchedAfterMount]);
  // Not with Movement off.
  return roll && movement;
}

/** The days on record, asked in one way by the calendar and the postcard under it. */
export function useDays() {
  const services = useServices();
  return useQuery({
    queryKey: ["todayHistory", "progress"],
    // With the clock of the read: a page left open over 4:00 has the marks and the month of one day.
    queryFn: async () => ({ ...(await services.todayHistory()), now: Date.now() }),
    refetchOnMount: "always",
  });
}
