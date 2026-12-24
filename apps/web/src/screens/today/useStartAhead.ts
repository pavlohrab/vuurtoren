import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import type { TodayView } from "../../services/types.js";

/** A page that always moves gives no idle moment: then the code is read after this long (ms). */
const LATEST_MS = 3000;

/**
 * Reads the code of what Start opens, so that the first press shows it at once. `stands`: Today is
 * drawn, so this takes nothing from its own start.
 */
export function useStartAhead(view: TodayView | null, stands: boolean): void {
  const router = useRouter();
  const next = view?.next;
  const to = !stands || !next ? null : "review" in next ? "/review" : "/lesson";
  useEffect(() => {
    if (!to) return;
    const load = () => void router.preloadRoute({ to });
    // WebKit has no idle moments to ask for.
    if (typeof requestIdleCallback === "undefined") {
      const timer = setTimeout(load, LATEST_MS);
      return () => clearTimeout(timer);
    }
    const asked = requestIdleCallback(load, { timeout: LATEST_MS });
    return () => cancelIdleCallback(asked);
  }, [router, to]);
}
