/** What a day whose list is done still offers: words that are due, then new words, then tomorrow. */
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { AppServices } from "../../services/types.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { MORE_KEY, todayQuery } from "../../todayQuery.js";

type Tomorrow = NonNullable<Awaited<ReturnType<AppServices["tomorrowDue"]>>>;
type MoreToday =
  | { name: "wait" }
  /** `old` while the number of an earlier reading stands there: it starts nothing. */
  | { name: "due" | "new"; words: number; old: boolean }
  /** Null when nothing is known of tomorrow, undefined while it is asked. */
  | { name: "tomorrow"; tomorrow: Tomorrow | null | undefined };

/**
 * Asked with every reading of the day, so also after a lesson, a text, Review and a sync. What an
 * earlier reading said stays until the new answer is there. A question that fails counts as
 * nothing there, and the next one takes its place. Without an answer about due words nobody knows
 * whether some are left, so no new words are offered.
 */
export function useMoreToday(enabled = true) {
  const services = useServices();
  const qc = useQueryClient();
  const { dataUpdatedAt } = useQuery({ ...todayQuery(services, qc), enabled: false });
  const ask = <T>(name: string, queryFn: () => Promise<T>) => ({
    queryKey: [MORE_KEY, dataUpdatedAt, name],
    queryFn,
    enabled: enabled && dataUpdatedAt > 0,
    staleTime: Infinity,
    placeholderData: keepPreviousData<T>,
  });
  const due = useQuery(ask("due", () => services.moreDue()));
  // On its own: the button does not wait for what Optional shows.
  const slips = useQuery(
    ask("slips", () => services.slips("today", { noVoice: noVoiceNow(), only: "more" })),
  );
  const tomorrow = useQuery(ask("tomorrow", () => services.tomorrowDue()));

  const more = slips.data?.more;
  const now: MoreToday = due.isPending
    ? { name: "wait" }
    : due.data
      ? { name: "due", words: due.data.refs.length, old: due.isPlaceholderData || due.isFetching }
      : slips.isPending
        ? { name: "wait" }
        : !due.isError && more && !more.usedToday
          ? {
              name: "new",
              words: more.keys.length,
              old: [due, slips].some((q) => q.isPlaceholderData || q.isFetching),
            }
          : { name: "tomorrow", tomorrow: tomorrow.isError ? null : tomorrow.data };
  return { now, tomorrow: tomorrow.isError ? null : tomorrow.data };
}

/** Set when the last look was in the first week. */
const WEEK_KEY = "vuurtoren.today.firstWeek";

/**
 * Whether these are the learner's first seven days. Until it is read, the last look says it, so
 * that the card of a done day has the line for tomorrow in its place from the start.
 */
export function useFirstWeek(enabled = true): boolean {
  const services = useServices();
  const { data } = useQuery({
    queryKey: ["firstWeek"],
    queryFn: () => services.firstWeek(),
    refetchOnMount: "always",
    enabled,
  });
  const [last] = useState(() => readLocal(WEEK_KEY) === "1");
  useEffect(() => {
    if (data !== undefined) writeLocal(WEEK_KEY, data ? "1" : null);
  }, [data]);
  return data ?? last;
}
