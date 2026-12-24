/** The route in demo mode has the numbers of the mock. */
import { expect, it, vi } from "vitest";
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
  expect([sheet, listUsedUp]).toEqual([null, false]);
  expect(times).toEqual({ words: [2, 4], grammar: [1, 2], reading: [1, 1], level: [2, 4] });
  await expect(s.moveOn("A2")).rejects.toThrow();
});

it("the first day starts at A1 with nothing done", async () => {
  const { state, current, times } = await createMockServices({
    latencyMs: 0,
    native: true,
    day: "first",
  }).route();
  expect(times).toBeNull();
  expect(state.stops.map((x) => x.status)).toEqual(["current", "later", "later", "later"]);
  expect([current.words!.have, current.grammar.have, current.reading.have]).toEqual([0, 0, 0]);
});

it("words in Anki: no words goal", async () => {
  const { state, times } = await createMockServices({ latencyMs: 0 }).route();
  expect(times).toEqual({ words: null, grammar: [1, 2], reading: [1, 1], level: [1, 2] });
  expect(state.stops.map((x) => x.goals.words)).toEqual([null, null, null, null]);
});

it.each([
  ["anki", "A2", ["skipped", "current", "later", "later"]],
  ["b1", "B1", ["skipped", "skipped", "current", "later"]],
  ["done", "A2", ["reached", "current", "open", "later"]],
  ["end", "B2", ["reached", "reached", "reached", "current"]],
] as const)("has the mock's state %s by the address", async (name, place, statuses) => {
  vi.stubGlobal("location", { search: `?route=${name}` });
  const { state, current } = await createMockServices({ latencyMs: 0, native: true }).route();
  vi.unstubAllGlobals();
  expect(state.place).toBe(place);
  expect(state.stops.map((x) => x.status)).toEqual(statuses);
  expect(current.words === null).toBe(name === "anki");
});

it.each([
  ["sheet", "A2"],
  ["sheet-b2", "B2"],
] as const)("%s has the sheet of the goals to show, once", async (name, place) => {
  vi.stubGlobal("location", { search: `?route=${name}` });
  const s = createMockServices({ latencyMs: 0, native: true });
  vi.unstubAllGlobals();
  const { sheet, current } = await s.route();
  expect([sheet, current.done]).toEqual([place, true]);
  expect(await s.sheetDue(place)).toBe(true);
  await s.sheetSeen(place);
  expect([(await s.route()).sheet, await s.sheetDue(place)]).toEqual([null, false]);
});
