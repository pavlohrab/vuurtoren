/** What "Start lesson" of the command menu and Enter on Today open. */
import type { QueryClient, QueryState } from "@tanstack/react-query";
import type { useNavigate } from "@tanstack/react-router";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";

/** A day marked old, or one that has ended since it was read. */
export function isOld(state: QueryState<TodayView | null> | undefined): boolean {
  return !!state && (state.isInvalidated || (!!state.data && Date.now() >= state.data.plan.dayEnd));
}

/**
 * The day's next lesson. On a finished day the words that are still due, which goes on to Practice
 * when none are left. A lesson by choice in Practice on a day that had nothing to do, and with words
 * in Anki (`anki`, or a day that was read without a list). Nothing is read here: a day that is not
 * known yet goes to the lesson's page, which shows that it loads and goes on by itself (`next`).
 */
export function startNext(
  qc: QueryClient,
  navigate: ReturnType<typeof useNavigate>,
  anki = false,
): Promise<void> {
  const state = qc.getQueryState<TodayView | null>(TODAY_KEY);
  const view = isOld(state) ? undefined : state?.data;
  const over = !!view && !view.next && !view.counting;
  if (anki || view === null || (over && !(view.progress.finished && view.progress.total > 0)))
    return navigate({ to: "/practice", search: { start: "1" } });
  if (over) return navigate({ to: "/lesson", search: { due: "1", from: "today", next: "1" } });
  if (view?.next && "review" in view.next)
    return navigate({ to: "/review", search: { from: "today" } });
  return navigate({ to: "/lesson", search: { from: "today", next: "1" } });
}
