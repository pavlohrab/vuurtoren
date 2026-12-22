import { describe, expect, it } from "vitest";
import { MOCK_EXERCISES, createMockPractice } from "./mockPractice.js";

describe("demo practice", () => {
  it("a lesson of today's exercises has as many as the Practice screen says are due", async () => {
    const practice = createMockPractice(async () => {});
    const { due } = await practice.practiceOverview();
    expect(due).toBeGreaterThan(0);
    const lesson = await practice.startPractice({ dueOnly: true, size: 10 });
    expect(lesson).toHaveLength(due);
  });

  it("the demo word lesson never contains a topic-cloze, as in the app", async () => {
    const practice = createMockPractice(async () => {});
    const lesson = await practice.startPractice({ size: 50 });
    expect(lesson.length).toBeGreaterThan(0);
    expect(lesson.map((e) => e.kind)).not.toContain("topic-cloze");
    expect(MOCK_EXERCISES.map((e) => e.kind)).not.toContain("topic-cloze");
  });

  it("a topic answer schedules nothing, as in the app", async () => {
    const practice = createMockPractice(async () => {});
    const before = await practice.practiceOverview();
    const schuur = MOCK_EXERCISES.find((e) => e.kind === "gender" && e.key === "schuur")!;
    const ex = { ...schuur, topic: "de-het", fromTopic: true as const };
    const result = await practice.answerExercise(ex, {
      exerciseId: ex.id,
      answer: ex.answer,
      hintsUsed: 0,
      ms: 900,
    });
    expect(result.correct).toBe(true);
    expect(result.next).toBeUndefined();
    const after = await practice.practiceOverview();
    expect({ due: after.due, newAvailable: after.newAvailable }).toEqual({
      due: before.due,
      newAvailable: before.newAvailable,
    });
  });

  it("a topic miss comes back as itself and has no other example", async () => {
    const practice = createMockPractice(async () => {});
    const brug = MOCK_EXERCISES.find((e) => e.key === "brug" && e.prompt.sentence)!;
    expect(await practice.comeBack(brug)).not.toBeNull();
    const ex = { ...brug, topic: "de-het", fromTopic: true as const };
    expect(await practice.comeBack(ex)).toEqual({ ...ex, id: `${ex.id}-again`, repeat: true });
    expect(await practice.anotherExample(ex)).toBeNull();
  });
});
