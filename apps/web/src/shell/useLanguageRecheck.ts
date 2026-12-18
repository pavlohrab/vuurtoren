import { useEffect, useSyncExternalStore } from "react";
import { degradedEntries, subscribeDegraded } from "../services/degraded.js";
import type { AppServices } from "../services/types.js";

/** How often the language server is asked again while it is reported away. */
export const RECHECK_MS = 30_000;

/**
 * While the language server is reported away, ask it again every 30 s and when the app comes
 * back into view: its answer ends the outage (`languageHealth`). Without this, a phone that lost
 * its server once (a scan made away from home) kept Add text hidden until the app restarted,
 * since nothing else asks the server while Add text is hidden.
 */
export function useLanguageRecheck(services: Pick<AppServices, "languageHealth">): void {
  const away = useSyncExternalStore(subscribeDegraded, () =>
    degradedEntries().some((e) => e.source === "nlp"),
  );
  useEffect(() => {
    if (!away) return;
    // One request at a time: a timer tick and the app coming back into view can meet while the
    // last request still waits for its answer.
    let asking = false;
    const ask = () => {
      if (asking || document.visibilityState === "hidden") return;
      asking = true;
      void services
        .languageHealth()
        .catch(() => undefined)
        .finally(() => {
          asking = false;
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") ask();
    };
    const timer = setInterval(ask, RECHECK_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [away, services]);
}
