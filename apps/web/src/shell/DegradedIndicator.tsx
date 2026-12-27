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
  nlp: "New texts",
  translate: "Translation",
  anki: "Anki",
  ai: "AI provider",
  sync: "Sync",
};

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Settings → Your devices, where a stopped sync says what to do. */
const openDevices = (navigate: ReturnType<typeof useNavigate>) =>
  navigate({ to: "/settings", search: { section: "devices" } });

/**
 * A phone: the top bar hides while the page's heading shows, so a sync that stopped gets a line
 * above the page instead. Your devices says it in full, so the line is hidden there.
 */
export function SyncStoppedLine() {
  const stopped = useStoppedSync();
  if (!stopped) return null;
  return (
    <div className="shell-notices sync-stopped-line">
      <div className="shell-notice" role="status">
        <span className="shell-notice-text">{stopped.message}</span>
        <Button size="sm" onClick={stopped.open}>
          Open Your devices
        </Button>
      </div>
    </div>
  );
}

/** A stopped sync with its way to Your devices, for a page that draws the line itself. */
export function useStoppedSync(): { message: string; open: () => void } | null {
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
  const navigate = useNavigate();
  const here = useRouterState({
    select: (s) =>
      s.location.pathname === "/settings" &&
      ["devices", "sync"].includes(String((s.location.search as { section?: unknown }).section)),
  });
  const sync = entries.find((e) => e.source === "sync" && e.stopped);
  if (!sync || here) return null;
  return { message: sync.message, open: () => void openDevices(navigate) };
}

/** What works in a degraded way, with what can be done about it. */
function DegradedList({
  entries,
  onLeave,
}: {
  entries: readonly DegradedEntry[];
  onLeave: () => void;
}) {
  const navigate = useNavigate();
  return (
    <>
      <ul className="degraded-list">
        {entries.map((e) => (
          <li key={e.source}>
            <strong>{SOURCE_LABEL[e.source]}</strong>
            <span>{e.message}</span>
            <span className="degraded-meta">
              since {time(e.since)}
              {e.detail ? `, ${e.detail}` : ""}
            </span>
          </li>
        ))}
      </ul>
      {/* A stopped sync is fixed in Your devices, because trying again does not help. */}
      {entries.some((e) => e.stopped) ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onLeave();
            void openDevices(navigate);
          }}
        >
          Open Your devices
        </Button>
      ) : null}
      {entries.some((e) => !e.stopped) ? (
        <Button size="sm" variant="secondary" onClick={retryDegraded}>
          Try again
        </Button>
      ) : null}
    </>
  );
}

/** The same in the phone's More sheet, under its words "Limited features". */
export function DegradedSection({ onLeave }: { onLeave: () => void }) {
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
  if (entries.length === 0) return null;
  return (
    <section className="more-degraded" aria-labelledby="more-degraded-h">
      <h2 id="more-degraded-h">Limited features</h2>
      <DegradedList entries={entries} onLeave={onLeave} />
    </section>
  );
}

/**
 * The shared degraded signal: a quiet button with a details popover. Where the line has no room, as
 * in the sidebar, it says the popover's name, and a screen reader still hears the line.
 */
export function DegradedIndicator({ short = false }: { short?: boolean }) {
  const entries = useSyncExternalStore(subscribeDegraded, degradedEntries, degradedEntries);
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
          aria-label={`${label} Show details.`}
        >
          <CloudOff size={14} />
          <span className="topbar-degraded-text">{short ? "Limited features" : label}</span>
        </Button>
      }
    >
      <DegradedList entries={entries} onLeave={() => setOpen(false)} />
    </Popover>
  );
}
