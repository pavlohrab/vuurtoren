/** What "Start lesson" of the command menu and Enter on Today open. */
import type { QueryClient } from "@tanstack/react-query";
import type { useNavigate } from "@tanstack/react-router";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";

/**
 * The day's next lesson. A lesson by choice in Practice when the day is finished, and with words in
 * Anki (`anki`, or a day that was read without a list). Nothing is read here: a day that is not
 * known yet goes to the lesson's page, which shows that it loads and goes on by itself (`next`).
 */
export function startNext(
  qc: QueryClient,
  navigate: ReturnType<typeof useNavigate>,
  anki = false,
): Promise<void> {
  const state = qc.getQueryState<TodayView | null>(TODAY_KEY);
  const view = state?.isInvalidated ? undefined : state?.data;
  if (anki || view === null || (view && !view.next && !view.counting))
    return navigate({ to: "/practice", search: { start: "1" } });
  if (view?.next && "review" in view.next)
    return navigate({ to: "/review", search: { from: "today" } });
  return navigate({ to: "/lesson", search: { from: "today", next: "1" } });
}
