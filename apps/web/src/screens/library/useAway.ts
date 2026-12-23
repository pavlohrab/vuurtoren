import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";

type Away = "server" | "computer" | null;

/**
 * A phone whose server or computer gave the last sync no answer. `atOpen` is who that was as the
 * page opened (read before anything under the head is drawn): the line then stands on top and keeps
 * its room for the visit. Lost later, the line goes to the page's end. Either way nothing moves.
 */
export function useAway(): { known: boolean; away: Away; atOpen: Away } {
  const services = useServices();
  const phone = currentDevice().kind === "android";
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: phone,
  });
  const known = !phone || !sync.isPending;
  const s = sync.data;
  // Only a sync that got no answer: one that failed for another reason says so itself, and one
  // that stopped will not sync by itself. The language part alone being away is not this.
  const missed = !!s?.unreachable && !s.stopped && !s.needsKey;
  const away: Away =
    phone && s?.place?.kind === "server" && missed
      ? s.place.computer
        ? "computer"
        : "server"
      : null;
  const [atOpen, setAtOpen] = useState<Away | undefined>(undefined);
  if (known && atOpen === undefined) setAtOpen(away);
  return { known, away, atOpen: atOpen ?? null };
}
