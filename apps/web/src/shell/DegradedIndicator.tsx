import { useNavigate, useRouterState } from "@tanstack/react-router";
import { CloudOff } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { Button, Popover } from "@app/ui";
import {
  type DegradedEntry,
  degradedEntries,
  retryDegraded,
  subscribeDegraded,
} from "../services/degraded.js";

const SOURCE_LABEL: Record<DegradedEntry["source"], string> = {
  nlp: "Language server",
  translate: "Translation",
  anki: "Anki",
  ai: "AI provider",
  sync: "Sync",
};

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Settings → Your devices, where a stopped sync says what to do. */
export const openDevices = (navigate: ReturnType<typeof useNavigate>) =>
  navigate({ to: "/settings", search: { section: "devices" } });

/**
 * A phone: the top bar hides while the page's heading shows, so a sync that stopped gets a line
 * above the page instead. Your devices says it in full, so the line steps aside there.
 */
export function SyncStoppedLine() {
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
  const navigate = useNavigate();
  const here = useRouterState({
    select: (s) =>
      s.location.pathname === "/settings" &&
      ["devices", "sync"].includes(String((s.location.search as { section?: unknown }).section)),
  });
  const sync = entries.find((e) => e.source === "sync" && e.stopped);
  if (!sync || here) return null;
  return (
    <div className="shell-notices sync-stopped-line">
      <div className="shell-notice" role="status">
        <span className="shell-notice-text">{sync.message}</span>
        <Button size="sm" onClick={() => void openDevices(navigate)}>
          Open Your devices
        </Button>
      </div>
    </div>
  );
}

/** The shared degraded signal: a quiet top-bar button with a details popover. */
export function DegradedIndicator() {
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const first = entries[0];
  if (!first) return null;
  const label = entries.length > 1 ? `${first.message} (+${entries.length - 1})` : first.message;
  return (
    <Popover
      label="Limited features"
      className="degraded-pop"
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          className="topbar-degraded"
          aria-label={`Some features limited: ${label}. Details`}
        >
          <CloudOff size={14} />
          <span className="topbar-degraded-text">{label}</span>
        </Button>
      }
    >
      <ul className="degraded-list">
        {entries.map((e) => (
          <li key={e.source}>
            <strong>{SOURCE_LABEL[e.source]}</strong>
            <span>{e.message}</span>
            <span className="degraded-meta">
              since {time(e.since)}
              {e.detail ? ` · ${e.detail}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {/* A sync that stopped waits for the user in Your devices: trying again cannot help it. */}
      {entries.some((e) => e.stopped) ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setOpen(false);
            void openDevices(navigate);
          }}
        >
          Open Your devices
        </Button>
      ) : null}
      {entries.some((e) => !e.stopped) ? (
        <Button size="sm" variant="secondary" onClick={retryDegraded}>
          Retry
        </Button>
      ) : null}
    </Popover>
  );
}
