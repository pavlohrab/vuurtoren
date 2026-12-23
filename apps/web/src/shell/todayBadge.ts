/** The one badge of the menus: there are lessons left today. */
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useServices } from "../services/context.js";
import type { TodayView } from "../services/types.js";
import { NO_MENUS } from "./pages.js";

/** The query of the day's plan and how much of it is done. */
const TODAY_KEY = ["today"];

/** Null with words in Anki (no plan), on a day without items and on a done day. */
export function todayBadge(view: TodayView | null): { left: number } | null {
  const left = view?.progress.left ?? 0;
  return left > 0 ? { left } : null;
}

/**
 * At 4:00 and when the app comes back: the day's numbers are old. Nothing on screen changes; they
 * are read again at the next show (decision 22).
 */
export function refreshToday(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: TODAY_KEY, refetchType: "none" });
}

/**
 * An answer was saved, perhaps after its page was left: the number is old. It is read again at once
 * where the badge shows, and on leaving a lesson or a review. Nothing waits for it.
 */
export function refreshAfterAnswer(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: TODAY_KEY });
}

/**
 * How many items are left today, or null. Read again as the learner moves from page to page.
 * `menus` is false while a lesson runs on a page that has them.
 */
export function useTodayLeft(menus = true): number | null {
  const services = useServices();
  const qc = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const last = useRef(pathname);
  // A lesson and a review have no menus, so no badge: nothing is read for their cards.
  const view = useQuery({
    queryKey: TODAY_KEY,
    queryFn: () => services.today(),
    enabled: menus && !NO_MENUS.includes(pathname),
  });
  useEffect(() => {
    const from = last.current;
    last.current = pathname;
    if (from === pathname) return;
    // A lesson, a review and practice save answers: their end is a new count.
    if (NO_MENUS.includes(from) || from.endsWith("/practice"))
      // The query, on again, has begun its own read: that one will do.
      void qc.invalidateQueries({ queryKey: TODAY_KEY }, { cancelRefetch: false });
    else void qc.refetchQueries({ queryKey: TODAY_KEY, stale: true });
  }, [pathname, qc]);
  return todayBadge(view.data ?? null)?.left ?? null;
}
