import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshCw } from "lucide-react";
import { useToast } from "@app/ui";
import { lastSync, subscribeSync } from "../services/syncSeen.js";
import { plural } from "../format.js";

/** "just now", then full words: "1 minute ago", "2 hours ago", "3 days ago". */
const ago = (ms: number) => {
  const min = Math.round(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${plural(min, "minute")} ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${plural(hours, "hour")} ago`;
  return `${plural(Math.floor(hours / 24), "day")} ago`;
};

/** What came in from the other devices, said once as a short toast. The shell calls it once. */
export function useSyncToast(): void {
  const seen = useSyncExternalStore(subscribeSync, lastSync, lastSync);
  const toast = useToast();
  const shown = useRef(0);
  useEffect(() => {
    if (!seen || seen.at === shown.current) return;
    shown.current = seen.at;
    if (seen.applied > 0)
      toast("Synced", `${plural(seen.applied, "change")} came in from your other devices.`);
  }, [seen, toast]);
}

/**
 * The last sync, once this device has synced: a quiet dot, with "Synced 2 minutes ago" beside it in
 * the top bar of a wide screen, in More and at the foot of a wide sidebar.
 */
export function SyncIndicator() {
  const seen = useSyncExternalStore(subscribeSync, lastSync, lastSync);
  // The clock for "2 minutes ago", moved on every 30 s. A sync after it last moved reads "just now".
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!seen) return null;
  const label = `Synced ${ago(Math.max(0, now - seen.at))}`;
  return (
    <span className="topbar-sync" role="status" aria-label={label} title={label}>
      <i aria-hidden />
      {/* The column of signs has this in place of the dot and the words (the mock's). */}
      <RefreshCw size={16} className="topbar-sync-sign" aria-hidden />
      <span className="topbar-sync-text">{label}</span>
    </span>
  );
}
