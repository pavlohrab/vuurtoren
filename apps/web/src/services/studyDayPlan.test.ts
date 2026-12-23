import { describe, expect, it, vi } from "vitest";
import { createStudyDayPlan } from "./studyDayPlan.js";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("the study day's plan", () => {
  it("is kept for the day and the library, and built again for a restored library", async () => {
    const storage = memory();
    let library = "device-a";
    const build = vi.fn(async () => [library]);
    // Recreated as the app reopens; the browser storage stays.
    const open = () => createStudyDayPlan<string[]>("words", storage, undefined, () => library);

    expect(await open()("nl", 1, build)).toEqual(["device-a"]);
    expect(await open()("nl", 1, build)).toEqual(["device-a"]);
    expect(build).toHaveBeenCalledTimes(1);

    // A restore gives the database a new identity: the old library's plan is not reused.
    library = "device-b";
    expect(await open()("nl", 1, build)).toEqual(["device-b"]);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("is built again when what it goes by is another one, and not kept before that is there", async () => {
    const storage = memory();
    let n = 0;
    const build = async () => [String(++n)];
    const open = () => createStudyDayPlan<string[]>("words", storage);
    const plan = open();
    expect(await plan("nl", 1, build, null)).toEqual(["1"]);
    expect(await plan("nl", 1, build, null)).toEqual(["2"]);
    expect(await plan("nl", 1, build, "a")).toEqual(["3"]);
    expect(await plan("nl", 1, build, "a")).toEqual(["3"]);
    expect(await open()("nl", 1, build, "a")).toEqual(["3"]);
    expect(await plan("nl", 1, build, "b")).toEqual(["4"]);
    expect(await open()("nl", 1, build, "b")).toEqual(["4"]);
  });

  it("a build that ends after the plan was made again does not take its place", async () => {
    const storage = memory();
    const plan = createStudyDayPlan<string[]>("words", storage);
    let end: (value: string[]) => void = () => undefined;
    const old = plan("nl", 1, () => new Promise((done) => (end = done)), "a");
    const fresh = await plan("nl", 1, async () => ["new"], "b");
    end(["old"]);
    expect([await old, fresh]).toEqual([["old"], ["new"]]);
    const reopened = createStudyDayPlan<string[]>("words", storage);
    expect(await reopened("nl", 1, async () => ["built"], "b")).toEqual(["new"]);
  });
});
