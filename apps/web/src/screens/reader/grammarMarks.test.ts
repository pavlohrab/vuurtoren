import { topicForHit } from "@app/content";
import type { GrammarHit } from "@app/core";
import { describe, expect, it } from "vitest";
import { FREQUENT } from "../../services/grammarLevels.js";
import { hitsForTopic, marginMarks } from "./grammarMarks.js";

const hit = (topic: string, sent: number, i = sent * 10): GrammarHit => ({
  topic,
  tokens: [i],
  sent,
  start: 0,
  end: 1,
  note: "",
});

describe("grammar marks", () => {
  it("personal-pronouns, present-tense and prepositions never get a margin mark", () => {
    const hits = [
      hit("personal-pronouns", 0),
      hit("present-tense", 0, 1),
      hit("prepositions", 0, 2),
    ];
    expect(marginMarks(hits, { level: "A1" }).size).toBe(0);
    expect(marginMarks(hits, { level: "A2" }).size).toBe(0);
    // With focus on the topic, its hits show.
    const focus = topicForHit("personal-pronouns")!;
    expect(hitsForTopic(hits, focus)).toEqual([hits[0]]);
  });

  it("no frequent topic gets a margin mark", () => {
    for (const topic of FREQUENT)
      for (const level of ["A1", "A2", "B1", "B2"] as const)
        expect(marginMarks([hit(topic, 0)], { level }).size, `${topic} at ${level}`).toBe(0);
  });
});
