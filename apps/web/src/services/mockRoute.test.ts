/** The route in demo mode has the numbers of the mock. */
import { expect, it } from "vitest";
import { createMockServices } from "./mock.js";

it("on the way to A2, with A1 reached on 2 November", async () => {
  const s = createMockServices({ latencyMs: 0, native: true });
  const { state, current, sheet, listUsedUp, times } = await s.route();
  expect([state.place, state.start]).toEqual(["A2", "A1"]);
  expect(state.stops.map((x) => x.status)).toEqual(["reached", "current", "later", "later"]);
  const reached = new Date(state.stops[0]!.reachedAt!);
  expect([reached.getDate(), reached.getMonth()]).toEqual([2, 10]);
  expect(reached.getTime()).toBeLessThan(Date.now());
  expect(state.stops[0]!.goals.done).toBe(true);
  expect(current).toMatchObject({
    stop: "A2",
    words: { have: 1202, need: 1600 },
    grammar: { have: 9, need: 17 },
    reading: { have: 2350, need: 5000 },
    done: false,
  });
  expect(state.stops.map((x) => x.goals.grammar.need)).toEqual([13, 17, 18, 5]);
  expect([sheet, listUsedUp, times]).toEqual([null, false, null]);
  await expect(s.moveOn("A2")).rejects.toThrow();
});

it("the first day starts at A1 with nothing done", async () => {
  const { state, current } = await createMockServices({
    latencyMs: 0,
    native: true,
    day: "first",
  }).route();
  expect(state.stops.map((x) => x.status)).toEqual(["current", "later", "later", "later"]);
  expect([current.words!.have, current.grammar.have, current.reading.have]).toEqual([0, 0, 0]);
});

it("words in Anki: no words goal", async () => {
  const { state } = await createMockServices({ latencyMs: 0 }).route();
  expect(state.stops.map((x) => x.goals.words)).toEqual([null, null, null, null]);
});
