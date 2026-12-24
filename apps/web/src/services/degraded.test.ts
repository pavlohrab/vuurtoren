import { NlpClient, NlpError } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDegraded,
  degradedEntries,
  onDegradedRetry,
  reportDegraded,
  resetDegraded,
  retryDegraded,
  subscribeDegraded,
  reportSyncFailed,
  syncFailed,
  syncUnreachable,
  watchClient,
} from "./degraded.js";
import { SyncPlaceError } from "../sync/errors.js";
import { freshnessHeld, holdFreshness, onFreshnessReleased } from "./freshness.js";
import { nlpOutage } from "./liveSettings.js";

afterEach(() => resetDegraded());

describe("degraded signal", () => {
  it("keeps one entry per source with the first failure time", () => {
    const seen = vi.fn();
    const off = subscribeDegraded(seen);
    reportDegraded("nlp", "down", new Error("a"), 1000);
    reportDegraded("nlp", "down", new Error("b"), 2000);
    reportDegraded("anki", "closed", undefined, 3000);
    expect(degradedEntries()).toEqual([
      { source: "nlp", message: "down", since: 1000 },
      { source: "anki", message: "closed", since: 3000 },
    ]);
    clearDegraded("nlp");
    expect(degradedEntries().map((e) => e.source)).toEqual(["anki"]);
    expect(seen).toHaveBeenCalledTimes(3);
    off();
  });

  it("marks a sync that stopped, so the shell offers Your devices instead of Try again", () => {
    reportDegraded("sync", "stopped", undefined, 1000, { stopped: true });
    expect(degradedEntries()).toEqual([
      { source: "sync", message: "stopped", since: 1000, stopped: true },
    ]);
    // The same message without the mark is a change, not a repeat.
    reportDegraded("sync", "stopped", undefined, 2000);
    expect(degradedEntries()).toEqual([{ source: "sync", message: "stopped", since: 1000 }]);
  });

  it("a sync that stopped says it once: no detail under the message", () => {
    reportSyncFailed(
      "server",
      new Error("Your server did not accept the sync token."),
      "refused",
      1000,
    );
    expect(degradedEntries()).toEqual([
      { source: "sync", message: syncFailed("server", "refused"), since: 1000, stopped: true },
    ]);
    // A place that can't be reached has no raw reason under its message either.
    reportSyncFailed(
      "server",
      new SyncPlaceError("Cannot reach your server.", { unreachable: true }),
      null,
      2000,
    );
    expect(degradedEntries()).toEqual([
      {
        source: "sync",
        message: syncUnreachable("server"),
        since: 1000,
      },
    ]);
  });

  it("retry clears everything and notifies", () => {
    const retried = vi.fn();
    const off = onDegradedRetry(retried);
    reportDegraded("ai", "x");
    retryDegraded();
    expect(degradedEntries()).toEqual([]);
    expect(retried).toHaveBeenCalledOnce();
    off();
  });

  it("a watched client reports outages and clears on success", async () => {
    let fail: unknown = null;
    const client = watchClient(
      {
        ping: () => (fail ? Promise.reject(fail) : Promise.resolve("pong")),
      },
      "nlp",
      nlpOutage,
    );
    fail = new NlpError("NLP service unreachable", null);
    await expect(client.ping()).rejects.toBe(fail);
    expect(degradedEntries()[0]?.source).toBe("nlp");
    // A refused request (e.g. 503: dictionary not built) is not an outage.
    fail = new NlpError("NLP /gloss: HTTP 503", 503);
    await expect(client.ping()).rejects.toBe(fail);
    fail = null;
    await expect(client.ping()).resolves.toBe("pong");
    expect(degradedEntries()).toEqual([]);
  });

  it("a scan upload stopped by Cancel does not report the language server away", async () => {
    // The fetch never answers by itself; only Cancel ends it, as on the phone.
    const fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as typeof globalThis.fetch;
    const client = watchClient(new NlpClient({ url: "http://nlp.test", fetch }), "nlp", nlpOutage);
    const cancel = new AbortController();
    const upload = client.ocrPage(1, new Blob(["jpg"]), null, "nl", { signal: cancel.signal });
    cancel.abort();
    await upload.catch(() => undefined);
    expect(degradedEntries()).toEqual([]);
  });
});

describe("freshness holds", () => {
  it("runs the deferred check when the last hold is released", () => {
    const released = vi.fn();
    const off = onFreshnessReleased(released);
    const a = holdFreshness();
    const b = holdFreshness();
    expect(freshnessHeld()).toBe(true);
    a();
    a();
    expect(released).not.toHaveBeenCalled();
    b();
    expect(freshnessHeld()).toBe(false);
    expect(released).toHaveBeenCalledOnce();
    off();
  });
});

describe("sync that stopped answering", () => {
  it("names the place you chose", () => {
    expect(syncUnreachable("server")).toBe(
      "Sync can't reach your server. Your changes stay on this device.",
    );
    expect(syncUnreachable("computer")).toMatch(/^Sync can't reach your computer\./);
    expect(syncUnreachable("folder")).toMatch(/^Sync can't reach the folder\./);
    expect(syncUnreachable("webdav")).toMatch(/^Sync can't reach the WebDAV address\./);
  });
});

describe("sync that failed", () => {
  it("says the server logged the device out, not that it can't be reached", () => {
    expect(syncFailed("server", "loggedOut")).toBe(
      "The server logged this device out, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.",
    );
    const offline = new SyncPlaceError("Cannot reach your server.", { unreachable: true });
    expect(syncFailed("server", null, offline)).toBe(syncUnreachable("server"));
  });

  it("says can't reach only when the place did not answer, and names the reason Settings shows", () => {
    // A full sync space (507), a refused vault write (403) and a crash (500) are answers.
    const full = new SyncPlaceError("The sync space on this server is full (2048 MB).");
    expect(syncFailed("server", null, full)).toBe(
      "Sync with your server did not finish. Your changes stay on this device.",
    );
    expect(syncFailed("computer", null, full)).toMatch(/^Sync with your computer did not finish\./);
    expect(syncFailed("server", null, new Error("Something else"))).not.toMatch(/can't reach/);
    reportSyncFailed("server", full, null, 1000);
    expect(degradedEntries()).toEqual([
      {
        source: "sync",
        message: "Sync with your server did not finish. Your changes stay on this device.",
        since: 1000,
      },
    ]);
  });

  it("says a refused place refused, never that it can't be reached", () => {
    expect(syncFailed("server", "refused")).toBe(
      "Your server did not accept this device, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.",
    );
    // A phone pairs with its computer again by scanning its code, as Settings offers.
    expect(syncFailed("computer", "refused")).toBe(
      "Your computer did not accept this device, so sync stopped. Open Settings → Your devices and press Scan the code again.",
    );
    expect(syncFailed("webdav", "refused")).toBe(
      "The WebDAV address did not accept the username or password, so sync stopped. Open Settings → Your devices, press Stop syncing, and connect this device again.",
    );
    for (const kind of ["server", "computer", "webdav"] as const)
      for (const stopped of ["loggedOut", "refused", "otherData"] as const)
        expect(syncFailed(kind, stopped)).not.toMatch(/can't reach/);
  });

  it("says a place no longer holds this device's sync data, also when it holds other data", () => {
    expect(syncFailed("server", "otherData")).toBe(
      "Your server no longer holds this device's sync data, so sync stopped. Open Settings → Your devices, press Stop syncing, and set up sync again.",
    );
    expect(syncFailed("folder", "otherData")).toMatch(/^The folder no longer holds /);
    // A phone gets the computer's key again by scanning its code, on the screen it is sent to.
    expect(syncFailed("computer", "otherData")).toBe(
      "Your computer no longer holds this device's sync data, so sync stopped. Open Settings → Your devices and press Scan the code again.",
    );
  });
});

describe("sync stopped after a restore", () => {
  it.each(["this phone", "this computer"] as const)(
    "says that the restore is the cause, %s",
    (here) => {
      const said = `You restored a backup, so ${here} has to be connected again. Open Settings → Your devices, press Stop syncing, then connect ${here} again with a new pairing code.`;
      expect(syncFailed("server", "refused", undefined, here)).toBe(said);
      expect(syncFailed("server", "loggedOut", undefined, here)).toBe(said);
      expect(syncFailed("computer", "refused", undefined, here)).toBe(said);
      // A 403 stops nothing, and Your devices names the restore all the same.
      expect(syncFailed("server", null, undefined, here)).toBe(said);
    },
  );

  it("keeps the message of a place that has no pairing code, and of a sync that did not stop", () => {
    expect(syncFailed("webdav", "refused", undefined, "this computer")).toContain(
      "did not accept the username or password",
    );
    expect(syncFailed("server", null, undefined)).toContain("did not finish");
  });
});
