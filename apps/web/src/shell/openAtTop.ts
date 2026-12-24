/**
 * A page of this list starts at its top when a link opens it, not where the page before was
 * scrolled to: all pages share one scroller. A step back leaves the scroller alone.
 */
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { pageOf } from "./pages.js";

/** Progress, Your route, and the page that a link at the foot of Progress opens. */
const AT_TOP: readonly string[] = ["/progress", "/route", "/grammar"];

export function useOpenAtTop(page: HTMLElement | null): void {
  const router = useRouter();
  useEffect(() => {
    if (!page) return;
    return router.subscribe("onRendered", ({ fromLocation: from, toLocation: to }) => {
      if (!from || pageOf(from.pathname) === pageOf(to.pathname)) return;
      if (!AT_TOP.includes(pageOf(to.pathname))) return;
      if ((to.state.__TSR_index ?? 0) < (from.state.__TSR_index ?? 0)) return;
      page.scrollTop = 0;
    });
  }, [page, router]);
}
