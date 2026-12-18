/**
 * Where a new text is prepared, as Add text needs to know it. A computer prepares texts itself.
 * A phone uses its server, or the computer it is paired with while that computer is on the same
 * Wi-Fi with Vuurtoren open (checked every 15 s while Add text is open).
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { degradedEntries, subscribeDegraded } from "../services/degraded.js";
import { useServices } from "../services/context.js";
import { currentDevice } from "./index.js";

/** `trouble`: a phone paired with its computer can't add texts through it now, and why. */
export type ImportServer = "ready" | "none" | "checking" | { trouble: string };

export function useImportServer(): ImportServer {
  const services = useServices();
  const phone = currentDevice().kind === "android";
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: phone,
  });
  const place = sync.isSuccess ? sync.data.place : undefined;
  const computer = place?.kind === "server" && place.computer === true;
  const reachable = useQuery({
    queryKey: ["import", "computer"],
    queryFn: () => services.computerState(),
    enabled: phone && computer,
    staleTime: 0,
    refetchInterval: 15_000,
    retry: false,
  });
  // A server reported away (its outage ends when it answers again, `useLanguageRecheck`).
  const away = useSyncExternalStore(subscribeDegraded, () =>
    degradedEntries().some((e) => e.source === "nlp"),
  );
  // Whether Photo is offered, and how scans are read, depend on the language server (the
  // server's or the computer's): ask again as soon as it comes or goes, not after the 5 minutes
  // that answer is kept.
  const qc = useQueryClient();
  const ready = reachable.data?.ready;
  const seen = useRef<{ ready: boolean | undefined; away: boolean }>({ ready: undefined, away });
  useEffect(() => {
    const before = seen.current;
    seen.current = { ready, away };
    if ((ready === undefined || ready === before.ready) && away === before.away) return;
    void qc.invalidateQueries({ queryKey: ["ocr-available"] });
    void qc.invalidateQueries({ queryKey: ["scan-note"] });
  }, [ready, away, qc]);
  if (!phone) return "ready";
  if (!sync.isSuccess) return "checking";
  if (place === null) return "none";
  if (!computer) return "ready";
  if (reachable.isPending) return "checking";
  const state = reachable.data;
  return state && !state.ready ? { trouble: state.message } : "ready";
}
