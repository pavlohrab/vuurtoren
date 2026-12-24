/** Which state of Your devices a sync status is. One state at a time decides the page. */
import { placeName } from "@app/db";
import { currentDevice } from "../../../platform/index.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { useIsComputer } from "../../../shell/isComputer.js";

export type DeviceView =
  | { kind: "new" }
  | { kind: "paired" }
  | { kind: "on"; away: boolean }
  | { kind: "locked" }
  | {
      kind: "stopped";
      why: "logged-out" | "refused" | "other-data" | "gone" | "restored";
      /** A phone's computer: its code, scanned again, is the next step. */
      canScan: boolean;
    };

type Place = NonNullable<SyncStatus["place"]>;

/** "your server", "your computer", "the folder", as the messages of sync name it. */
export const nameOf = (place: Place, form: "the" | "The" = "the"): string =>
  placeName(place.computer ? "computer" : place.kind, form);

/** What is lost with a stop differs, so an unknown error is never read as "not reachable". */
const unreachable = (place: Place, error: string | null): boolean =>
  error === `Cannot reach ${nameOf(place)}.`;

export function deviceView(s: SyncStatus): DeviceView {
  const { place, stopped, error } = s;
  if (!place) return { kind: s.paired ? "paired" : "new" };
  if (s.restored) return { kind: "stopped", why: "restored", canScan: false };
  if (stopped) {
    const why =
      stopped === "loggedOut"
        ? "logged-out"
        : stopped === "refused"
          ? "refused"
          : error?.includes("no longer holds")
            ? "gone"
            : "other-data";
    return { kind: "stopped", why, canScan: !!(error && place.computer && s.scan) };
  }
  if (s.needsKey) return { kind: "locked" };
  return { kind: "on", away: unreachable(place, error) };
}

/** The focus of a button that has gone, on the first of these headings that is there. */
export function focusOn(...ids: string[]): void {
  if (document.activeElement !== document.body) return;
  const heading = ids.map((id) => document.getElementById(id)).find((el) => el !== null);
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** "10:42" in this device's own time, and "10:42, 12 Dec" for another day. */
export function atTime(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString()
    ? time
    : `${time}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}

/** What a sentence calls this device: "this phone", or "this computer". */
export function useThisDevice(): "this phone" | "this computer" {
  const computer = useIsComputer(false);
  const { kind } = currentDevice();
  // The app knows what it runs on. A tablet has the layout of a computer.
  if (kind === "android") return "this phone";
  return kind === "desktop" || computer ? "this computer" : "this phone";
}
