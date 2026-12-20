import { topicForHit } from "@app/content";
import type { GrammarHit } from "@app/core";
import { describe, expect, it } from "vitest";
import { FREQUENT, NEW_IN_0_4_7 } from "../../services/grammarLevels.js";
import { loadStories } from "../../services/stories.js";
import { hitsForTopic, marginMarks, suggestTopics, topicsInText } from "./grammarMarks.js";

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

  it("no topic new in 0.4.7 gets a margin mark until the mark rule is tuned for them", () => {
    for (const topic of NEW_IN_0_4_7)
      for (const level of ["A1", "A2", "B1", "B2"] as const)
        expect(marginMarks([hit(topic, 0)], { level }).size, `${topic} at ${level}`).toBe(0);
  });

  it("the bundled stories get the same margin marks as before the 0.4.7 detectors", async () => {
    const stories = await loadStories();
    expect(stories).toHaveLength(35);
    for (const story of stories) {
      const hits = story.grammar ?? [];
      const old = hits.filter((h) => !NEW_IN_0_4_7.has(h.topic));
      for (const level of ["A1", "A2"] as const) {
        const marks = (hs: GrammarHit[]) =>
          [...marginMarks(hs, { level })].map(([sent, m]) => `${sent}:${m.topic.id}`);
        expect(marks(hits), `${story.slug} at ${level}`).toEqual(marks(old));
      }
    }
  });

  it("Suggested in the picker puts the frequent topics last", () => {
    // At A1, subject pronouns and the present tense score as high as possessives (A1).
    const hits = [
      hit("personal-pronouns", 0),
      hit("present-tense", 0, 1),
      hit("possessive-pronouns", 1),
    ];
    const ids = suggestTopics(topicsInText(hits), { level: "A1" }).map((t) => t.topic.id);
    expect(ids).toEqual(["possessive-pronouns", "personal-pronouns", "present-tense"]);
  });
});
