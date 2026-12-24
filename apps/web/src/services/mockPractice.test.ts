import { describe, expect, it } from "vitest";
import { STEP_OF, stageOf } from "@app/core";
import { MOCK_EXERCISES, createMockPractice } from "./mockPractice.js";

describe("demo practice", () => {
  it("a lesson of today's exercises has as many as the Practice screen says are due", async () => {
    const practice = createMockPractice(async () => {});
    const { due } = await practice.practiceOverview();
    expect(due).toBeGreaterThan(0);
    const lesson = await practice.startPractice({ dueOnly: true, size: 10 });
    expect(lesson).toHaveLength(due);
  });

  it("a lesson of words at Build has exercises, also of words the demo has none of", async () => {
    const practice = createMockPractice(async () => {});
    const lesson = await practice.startPractice({ keys: ["de", "zijn"], atRung: 2 });
    expect(lesson.length).toBeGreaterThan(0);
    expect(lesson.map((e) => stageOf(STEP_OF[e.kind]))).toEqual(lesson.map(() => 2));
    expect(await practice.startPractice({ keys: ["de", "zijn"] })).toEqual([]);
  });

  it("the demo word lesson never contains a topic-cloze, as in the app", async () => {
    const practice = createMockPractice(async () => {});
    const lesson = await practice.startPractice({ size: 50 });
    expect(lesson.length).toBeGreaterThan(0);
    expect(lesson.map((e) => e.kind)).not.toContain("topic-cloze");
    expect(MOCK_EXERCISES.map((e) => e.kind)).not.toContain("topic-cloze");
  });

  it("the first right answer moves its word up, for the look of it", async () => {
    const practice = createMockPractice(async () => {});
    const say = async (kind: string, right = true) => {
      const ex = MOCK_EXERCISES.find((e) => e.kind === kind)!;
      const answer = right ? ex.answer : "fout";
      const got = await practice.answerExercise(ex, {
        exerciseId: ex.id,
        answer,
        hintsUsed: 0,
        ms: 1,
      });
      return got.movedUp;
    };
    expect(await say("meaning-choice", false)).toBeUndefined();
    expect(await say("meaning-choice")).toEqual({ rung: 2, first: true });
    expect(await say("gender")).toBeUndefined();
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

describe("a demo lesson of chosen kinds", () => {
  const practice = createMockPractice(async () => undefined);
  it.each(["gender", "scramble", "cloze-typed", "dictation", "say"] as const)(
    "has only %s, each word once",
    async (kind) => {
      const ex = await practice.startPractice({ kinds: [kind], size: 10 });
      expect(new Set(ex.map((e) => e.kind))).toEqual(new Set([kind]));
      expect(new Set(ex.map((e) => e.key)).size).toBe(ex.length);
    },
  );
  it("has cards of five pairs", async () => {
    const ex = await practice.startPractice({ kinds: ["pairs"], size: 10 });
    expect(ex.map((e) => e.pairs!.length)).toEqual([5, 5]);
    expect(await practice.startPractice({ kinds: ["pairs"], size: 5 })).toHaveLength(1);
  });
});
