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
});
