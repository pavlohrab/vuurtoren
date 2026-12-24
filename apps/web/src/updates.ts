/**
 * New versions for the Android app from GitHub. The computer app updates itself (the Tauri
 * updater); a store build (`VUURTOREN_STORE=play` at build time) is updated by its store.
 * For the APK from GitHub: at most once a day ask GitHub for the latest release, and when it is
 * newer than this app, Read shows a quiet card (UpdateCard). Not now hides it until the next
 * version. Settings can turn the check off. The state is per device (localStorage).
 */
import { currentDevice } from "./platform/index.js";
import { APP_VERSION, APP_STORE } from "./version.js";

const LATEST_RELEASE = "https://api.github.com/repos/pavlohrab/Vuurtoren/releases/latest";
const RELEASES = "https://github.com/pavlohrab/Vuurtoren/releases";

const KEY = "vuurtoren-updates";
const DAY = 24 * 60 * 60 * 1000;

export interface UpdateState {
  /** Off in Settings. */
  off?: boolean;
  /** When GitHub was last asked (ms). */
  checkedAt?: number;
  /** The newest version GitHub gave ("0.3.0"). */
  latest?: string;
  /** GitHub tag and short notes for `latest`. Older caches only have the version. */
  tag?: string;
  notes?: string[];
  /** The version Not now was pressed for. */
  dismissed?: string;
}

export function readUpdates(): UpdateState {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as UpdateState;
  } catch {
    return {};
  }
}

export function writeUpdates(state: UpdateState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // No storage (a private window): the card just comes back next time.
  }
}

/** Does this build check GitHub at all? The Android app from GitHub only. */
export function checksForUpdates(): boolean {
  return currentDevice().kind === "android" && APP_STORE === "";
}

/** "v0.3.0" → [0, 3, 0]; anything after the numbers ("-beta") is left out. */
function parts(v: string): number[] {
  return (v.replace(/^v/, "").match(/^\d+(\.\d+)*/)?.[0] ?? "0").split(".").map(Number);
}

/** Is version `a` newer than `b`? */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

export interface AvailableUpdate {
  version: string;
  url: string;
  notes: string[];
}

/** Preview the release's opening changes, before the installer information. */
function releaseHighlights(body: string): string[] {
  const changes = body.split(/^\s*---\s*$/m)[0] ?? "";
  return changes
    .replace(/^#{1,6}\s+[^\n]+$/gm, "")
    .split(/\n\s*\n|\n(?=\s*[-*+]\s)/)
    .map((entry) =>
      entry
        .trim()
        .replace(/^[-*+]\s+/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, (_, bold, code) => bold ?? code)
        .replace(/\s+/g, " "),
    )
    .filter(Boolean)
    .slice(0, 3)
    .map((entry) =>
      entry.length <= 140 ? entry : `${entry.slice(0, 140).replace(/\s+\S*$/, "")}…`,
    );
}

/**
 * The newer version to tell about, or null. Asks GitHub at most once a day (otherwise uses the
 * last answer); a failed request is quiet and tried again the next day.
 */
export async function availableUpdate(
  now = Date.now(),
  fetchImpl: typeof fetch = fetch,
  current = APP_VERSION,
): Promise<AvailableUpdate | null> {
  let state = readUpdates();
  if (state.off) return null;
  if (!state.checkedAt || now - state.checkedAt >= DAY) {
    let release: Pick<UpdateState, "latest" | "tag" | "notes"> = {};
    try {
      const res = await fetchImpl(LATEST_RELEASE, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (res.ok) {
        const { tag_name: tag, body } = (await res.json()) as {
          tag_name?: unknown;
          body?: unknown;
        };
        if (typeof tag === "string" && tag) {
          release = {
            latest: tag.replace(/^v/, ""),
            tag,
            notes: typeof body === "string" ? releaseHighlights(body) : [],
          };
        }
      }
    } catch {
      // Offline: ask again tomorrow.
    }
    state = { ...readUpdates(), ...release, checkedAt: now };
    writeUpdates(state);
  }
  return updateIn(state, current);
}

/** The newer version the last answer told about, without asking GitHub. */
export function storedUpdate(current = APP_VERSION): AvailableUpdate | null {
  return updateIn(readUpdates(), current);
}

function updateIn(state: UpdateState, current: string): AvailableUpdate | null {
  const { latest, dismissed, tag, notes } = state;
  if (state.off || !latest || !isNewer(latest, current) || latest === dismissed) return null;
  return {
    version: latest,
    url: tag ? `${RELEASES}/tag/${encodeURIComponent(tag)}` : `${RELEASES}/latest`,
    notes: notes ?? [],
  };
}
