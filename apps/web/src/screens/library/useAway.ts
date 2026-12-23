import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { degradedEntries, subscribeDegraded } from "../../services/degraded.js";

/**
 * A phone whose server or computer cannot be reached: who it is, and where the line about it goes.
 * "top" when that was so as the page opened (read from the last sync before anything under the head
 * is drawn), "end" when it was lost since, so nothing on the page moves.
 */
export function useAway(): {
  known: boolean;
  away: "server" | "computer" | null;
  at: "top" | "end";
} {
  const services = useServices();
  const phone = currentDevice().kind === "android";
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: phone,
  });
  const unanswered = useSyncExternalStore(subscribeDegraded, () =>
    degradedEntries().some((e) => e.source === "nlp"),
  );
  const known = !phone || !sync.isPending;
  const s = sync.data;
  // Only a sync that got no answer: one that failed for another reason says so itself.
  const missed = !!s?.unreachable && !s.stopped && !s.needsKey;
  const away =
    phone && s?.place?.kind === "server" && (unanswered || missed)
      ? s.place.computer
        ? "computer"
        : "server"
      : null;
  const [atOpen, setAtOpen] = useState<boolean | null>(null);
  if (known && (atOpen === null || (atOpen && !away))) setAtOpen(away !== null);
  return { known, away, at: atOpen ? "top" : "end" };
}
