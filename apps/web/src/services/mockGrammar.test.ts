import { describe, expect, it } from "vitest";
import { grammarTopic } from "@app/content";
import type { ExerciseKind } from "@app/core";
import { createMockServices } from "./mock.js";

const CLOZE_TOPICS = [
  "prepositions",
  "numbers",
  "adverbs",
  "dates-and-time",
  "indefinite-pronouns",
];

describe("demo grammar", () => {
  it("scores topics in each state, with one due for a refresh", async () => {
    const scores = await createMockServices({ latencyMs: 0 }).grammarScores();
    expect(scores["de-het"]).toMatchObject({ state: "mastered", refreshDue: false });
    expect(scores["separable-verbs"]).toMatchObject({ state: "mastered", refreshDue: true });
    expect(scores["inversion"]).toMatchObject({ state: "in-progress", answers: 8, right: 5 });
    expect(scores["negation"]).toBeUndefined();
  });

  it.each(CLOZE_TOPICS)("the topic cloze of %s is ready and fills a session", async (id) => {
    const services = createMockServices({ latencyMs: 0 });
    const topic = grammarTopic(id)!;
    const opts = { topicId: id, detects: topic.detects, kinds: topic.practice as ExerciseKind[] };
    expect(await services.topicPracticeReady(opts)).toBe(true);
    const session = await services.startTopicPractice({ ...opts, size: 10 });
    const cloze = session.filter((e) => e.kind === "topic-cloze");
    expect(cloze.length).toBeGreaterThanOrEqual(5);
    for (const ex of cloze) {
      expect(ex.prompt.translation).toBeTruthy();
      expect(ex.choices).toContain(ex.answer);
    }
  });
});
