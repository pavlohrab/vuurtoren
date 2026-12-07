import { describe, expect, it } from "vitest";
import { named, probe, speedReport, timed } from "./speed.js";

describe("the speed report", () => {
  it("times calls and keeps each function the same on every read", async () => {
    const obj = timed(
      {
        async slow() {
          return 1;
        },
        plain: 3,
        sync: () => 2,
      },
      "t",
    );
    expect(obj.slow).toBe(obj.slow);
    expect(await obj.slow()).toBe(1);
    expect(obj.sync()).toBe(2);
    expect(obj.plain).toBe(3);
    const r = speedReport();
    expect(r).toMatch(/t\.slow/);
    expect(r).toMatch(/t\.sync/);
  });

  it("wraps a frozen object too (the computer app's bridge is frozen)", async () => {
    const frozen = Object.freeze({
      async exec(sql: string) {
        return sql.length;
      },
    });
    const db = timed(frozen, "db");
    expect(await db.exec("abc")).toBe(3);
    expect(speedReport()).toMatch(/db\.exec/);
  });

  it("lists replays, waits on the db queue and db calls per event type, after the old sections", () => {
    probe.replayed?.(120);
    probe.replayed?.(80);
    probe.applied?.("WordLookedUp", 3);
    probe.applied?.("WordLookedUp", 5);
    probe.applied?.("SettingChanged", 1);
    probe.waited?.("repo.events", 40);
    probe.waited?.("repo.events", 10);
    const r = speedReport();
    expect(r).toMatch(/Replays: 2, 200 ms in all/);
    expect(r).toMatch(/Waiting on the db queue[^\n]*\n\s+50 · +2 · +40 · repo\.events/);
    expect(r).toMatch(/Db calls per event type[^\n]*\n\s+8 · +2 · WordLookedUp/);
    expect(r.indexOf("Calls (total")).toBeLessThan(r.indexOf("Replays:"));
  });

  it("names the repository call while it joins the queue, and not after", async () => {
    let during: string | undefined;
    const repo = named(
      {
        async events() {
          during = probe.caller;
          return 1;
        },
        plain: 2,
      },
      "repo",
    );
    expect(repo.plain).toBe(2);
    expect(await repo.events()).toBe(1);
    expect(during).toBe("repo.events");
    expect(probe.caller).toBeUndefined();
  });
});
