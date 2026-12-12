import { describe, expect, it } from "vitest";
import { createMockPractice } from "./mockPractice.js";

describe("demo practice", () => {
  it("a lesson of today's exercises has as many as the Practice screen says are due", async () => {
    const practice = createMockPractice(async () => {});
    const { due } = await practice.practiceOverview();
    expect(due).toBeGreaterThan(0);
    const lesson = await practice.startPractice({ dueOnly: true, size: 10 });
    expect(lesson).toHaveLength(due);
  });
});
