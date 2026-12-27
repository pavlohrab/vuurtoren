/** The app's own dictionary code gives an empty dictionary when the server fails. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DAY,
  DAY0,
  bare,
  closeAll,
  dueItems,
  todaySetup,
  usedApp,
  waited,
  type TodayKit,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await closeAll();
});

const words = Array.from({ length: 6 }, (_, i) => `woord${i}`);
const never = () => new Promise<never>(() => undefined);
/** How long the next question to the server is waited for. */
const nextWait = async (kit: TodayKit) =>
  (await waited(() => kit.practice.serverLimit(10_000).wait<unknown>(never, null))).ms;
/** A device without a pack, whose server answers the questions for English after 12 s. */
async function device(answer: (lemmas: string[]) => Promise<Record<string, never[]>>) {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const kit = await todaySetup({
    starter: [],
    events: [...usedApp(), ...dueItems(6, DAY0 - DAY, words)],
    gloss: (lemmas) =>
      new Promise((done, fail) => setTimeout(() => void answer(lemmas).then(done, fail), 12_000)),
    practice: {
      data: { degraded: () => false, forms: never, similar: never, sentences: never },
    },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  await waited(() => kit.services.today());
  await waited(() => kit.services.todayCounted());
  await vi.advanceTimersByTimeAsync(5000);
  return kit;
}

describe("a wait after a question for English that took too long", () => {
  it("stays short when the question failed in the end", async () => {
    const kit = await device(() => Promise.reject(new Error("away")));
    expect(await nextWait(kit)).toBeLessThanOrEqual(1500);
  });

  it.each<[string, (lemmas: string[]) => Promise<Record<string, never[]>>]>([
    ["English", (l) => bare([]).dictionary!(l) as Promise<Record<string, never[]>>],
    ["that it knows no word", async (l) => Object.fromEntries(l.map((w) => [w, []]))],
    ["nothing at all", async () => ({})],
  ])("gives the server its time again when it said %s", async (_what, answer) => {
    const kit = await device(answer);
    expect(await nextWait(kit)).toBeGreaterThan(1500);
  });
});
