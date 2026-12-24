import { afterEach, describe, expect, it, vi } from "vitest";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { LoggedOutError, readError } from "../../../sync/errors.js";
import { serverStore } from "../../../sync/serverStore.js";
import { type DeviceView, atTime, deviceView } from "./deviceState.js";

const OFF: SyncStatus = {
  desktop: false,
  places: ["server"],
  scan: false,
  paired: null,
  pairedEmpty: false,
  place: null,
  deviceName: "Pixel 8",
  last: null,
  error: null,
  needsKey: false,
  stopped: null,
  devices: [],
  problems: [],
};
const server = { kind: "server", label: "Vuurtoren server · vuurtoren.example" } as const;
const computer = { kind: "server", label: "Your computer", computer: true } as const;

const stopped = (why: string, canScan = false) => ({ kind: "stopped", why, canScan }) as DeviceView;

describe("deviceView", () => {
  it.each<[string, Partial<SyncStatus>, DeviceView]>([
    ["nothing is set up", {}, { kind: "new" }],
    ["connected, no passphrase yet", { paired: "https://a.example" }, { kind: "paired" }],
    ["sync is on", { place: server }, { kind: "on", away: false }],
    [
      "the server can't be reached",
      { place: server, error: "Cannot reach your server." },
      { kind: "on", away: true },
    ],
    [
      "the computer can't be reached",
      { place: computer, error: "Cannot reach your computer." },
      { kind: "on", away: true },
    ],
    [
      "the folder can't be reached",
      { place: { kind: "folder", label: "Folder · Sync" }, error: "Cannot reach the folder." },
      { kind: "on", away: true },
    ],
    [
      "the server answered, but the sync did not finish",
      { place: server, error: "Your server is full." },
      { kind: "on", away: false },
    ],
    [
      "the key is missing",
      { place: server, needsKey: true, error: "This device does not have its sync key." },
      { kind: "locked" },
    ],
    ["logged out", { place: server, stopped: "loggedOut", error: "Out." }, stopped("logged-out")],
    ["refused", { place: server, stopped: "refused", error: "No." }, stopped("refused")],
    [
      "refused by the computer, on a phone that scans",
      { place: computer, scan: true, stopped: "refused", error: "No." },
      stopped("refused", true),
    ],
    [
      "refused by the computer, without a camera",
      { place: computer, stopped: "refused", error: "No." },
      stopped("refused"),
    ],
    [
      "other data in the place",
      { place: server, stopped: "otherData", error: "Your server now holds different sync data." },
      stopped("other-data"),
    ],
    [
      "no data in the place",
      {
        place: server,
        stopped: "otherData",
        error: "Your server no longer holds this device's sync data.",
      },
      stopped("gone"),
    ],
    [
      "a restored backup",
      { place: server, restored: true, error: "Two devices use the same connection." },
      stopped("restored"),
    ],
    [
      "a restored backup on a phone that scans: Stop syncing is the way",
      { place: computer, scan: true, restored: true, error: "Two devices." },
      stopped("restored"),
    ],
    // The passphrase does not bring back a sign-in that the server took away.
    [
      "logged out, and the key is missing too",
      { place: server, stopped: "loggedOut", needsKey: true, error: "Out." },
      stopped("logged-out"),
    ],
  ])("%s", (_, over, view) => {
    expect(deviceView({ ...OFF, ...over })).toEqual(view);
  });

  it("knows the errors that the server's store really gives", async () => {
    const lost = serverStore("https://a.example", "t", () => Promise.reject(new TypeError("x")));
    const offline = (await lost.list("x").catch((e: Error) => e)) as Error;
    const proxy = await readError(new Response("<html>", { status: 502 }), "server");
    const full = await readError(
      Response.json({ ok: false, error: "The sync space is full." }, { status: 507 }),
      "server",
    );
    const away = (e: Error) => deviceView({ ...OFF, place: server, error: e.message });
    expect(away(offline)).toEqual({ kind: "on", away: true });
    expect(away(proxy)).toEqual({ kind: "on", away: true });
    expect(away(full)).toEqual({ kind: "on", away: false });
    expect(away(new LoggedOutError())).toEqual({ kind: "on", away: false });
  });
});

describe("the time of a log-out is written in the device's own time", () => {
  afterEach(() => vi.unstubAllEnvs());
  const at = Date.UTC(2026, 11, 24, 9, 42);

  it("today: the time alone", () => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    expect(atTime(at, at + 60_000)).toBe("10:42");
    vi.stubEnv("TZ", "UTC");
    expect(atTime(at, at + 60_000)).toBe("09:42");
  });

  it("another day: with its date, so that yesterday's time is not read as today's", () => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    expect(atTime(at, at + 24 * 3_600_000)).toBe("10:42, 24 Dec");
  });
});
