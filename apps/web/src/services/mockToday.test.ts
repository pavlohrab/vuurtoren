import { describe, expect, it } from "vitest";
import { createMockServices } from "./mock.js";

describe("Today in demo mode", () => {
  it("is a normal day: 40 items, 4 lessons, 20 minutes, words then Separable verbs", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const t = (await services.today())!;
    expect(t.progress).toMatchObject({ total: 40, done: 0, lessons: 4 });
    expect([t.minutes, t.minutesLeft, t.size]).toEqual([20, 20, 10]);
    expect(t.stepNames).toEqual(["Your words", "Separable verbs"]);
    expect(t.plan.steps.map((s) => s.items.length)).toEqual([32, 8]);
    const start = (await services.startToday())!;
    expect([start.stepName, start.lesson.index, start.lesson.of]).toEqual(["Your words", 1, 4]);
    expect(start.exercises.length).toBeGreaterThan(0);
  });

  it("has no list when the words are in Anki", async () => {
    const services = createMockServices({ latencyMs: 0 });
    expect([await services.today(), await services.startToday()]).toEqual([null, null]);
  });
});
