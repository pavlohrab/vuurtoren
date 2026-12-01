import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useToast } from "@app/ui";
import { lastSync, subscribeSync } from "../services/syncSeen.js";
import { plural } from "../format.js";

const ago = (ms: number) => {
  const min = Math.round(ms / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

/**
 * B7 (mock 14, A): a quiet dot in the top bar once this device has synced, "Synced 2 min ago"
 * beside it on a wide screen; what came in from the other devices shows as a short toast.
 */
export function SyncIndicator() {
  const seen = useSyncExternalStore(subscribeSync, lastSync, lastSync);
  const toast = useToast();
  const shown = useRef(0);
  // The clock for "2 min ago", moved on every 30 s and at each sync.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!seen || seen.at === shown.current) return;
    shown.current = seen.at;
    setNow(Date.now());
    if (seen.applied > 0)
      toast("Synced", `${plural(seen.applied, "change")} came in from your other devices.`);
  }, [seen, toast]);
  if (!seen) return null;
  const label = `Synced ${ago(Math.max(0, now - seen.at))}`;
  return (
    <span className="topbar-sync" role="status" aria-label={label} title={label}>
      <i aria-hidden />
      <span className="topbar-sync-text">{label}</span>
    </span>
  );
}
