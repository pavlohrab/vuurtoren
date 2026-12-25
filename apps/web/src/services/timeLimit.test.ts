import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serverLimits } from "./timeLimit.js";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
afterEach(() => void vi.useRealTimers());

/** A server whose answers come when the test says so, and the time its limits give. */
function server() {
  const limit = serverLimits(() => performance.now());
  /** Asks something that is too late after 10 seconds. */
  const ask = (heard?: (got: string) => boolean) => {
    let answer!: (got: string) => void;
    let fail!: (e: Error) => void;
    const asked = new Promise<string>((done, no) => ((answer = done), (fail = no)));
    const waits = limit(10_000).wait(() => asked, "late", heard);
    return { answer, fail, waits };
  };
  /** How long the next question is waited for. */
  const patience = async () => {
    const from = performance.now();
    const wait = limit(10_000).wait(() => new Promise<string>(() => undefined), "late");
    await vi.advanceTimersToNextTimerAsync();
    await wait;
    return performance.now() - from;
  };
  return { ask, patience };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("the limits for one server", () => {
  it("are short after a silence, for a minute", async () => {
    const { ask, patience } = server();
    const { waits } = ask();
    await pass(10_000);
    expect(await waits).toBe("late");
    expect(await patience()).toBe(500);
    await pass(60_000);
    expect(await patience()).toBe(10_000);
  });

  it("are whole again once the late answer came", async () => {
    const { ask, patience } = server();
    const { answer } = ask();
    await pass(12_000);
    answer("here");
    await pass(0);
    expect(await patience()).toBe(10_000);
  });

  it("stay short when the late question fails, or its answer says that the server is away", async () => {
    const { ask, patience } = server();
    const [failed, away] = [ask(), ask((got) => got !== "away")];
    await pass(12_000);
    failed.fail(new Error("away"));
    away.answer("away");
    await pass(0);
    expect(await patience()).toBe(500);
  });

  it("stay short when the answer is to an older question than the last silence", async () => {
    const { ask, patience } = server();
    const [older, newer] = [ask(), ask()];
    await pass(12_000);
    older.answer("here");
    await pass(0);
    expect(await patience()).toBe(500);
    newer.answer("here");
    await pass(0);
    expect(await patience()).toBe(10_000);
  });
});
