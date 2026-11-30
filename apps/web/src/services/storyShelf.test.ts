import { describe, expect, it } from "vitest";
import type { LearnerModel } from "@app/core";
import bundle from "../../../../content/stories/stories.json";
import { buildShelf } from "./storyShelfBuild.js";
import { loadStories, shelfCovers, storyCovers } from "./stories.js";
import { starterRanks } from "./textLevel.js";

describe("the story shelf's summary (SP4)", () => {
  it("gives every story the same cover numbers as the full stories", async () => {
    const full = await loadStories();
    const shelf = buildShelf(bundle as never);
    // A learner who knows some words, is learning some, ignores one and has seen one.
    const model: LearnerModel = new Map();
    let n = 0;
    for (const s of full)
      for (const t of s.tokens) {
        if (!t.is_word || model.has(t.lemma)) continue;
        const pick = n++ % 5;
        if (pick === 0) model.set(t.lemma, { state: "known", pKnown: 0.95 });
        else if (pick === 1) model.set(t.lemma, { state: "learning", pKnown: 0.5 });
        else if (pick === 2) model.set(t.lemma, { state: "seen", pKnown: 0.2 });
        else if (pick === 3 && n % 7 === 0) model.set(t.lemma, { state: "ignored", pKnown: 1 });
      }
    const texts = [{ id: "story:nl:x", sourceRef: `story:${full[0]!.slug}` }];
    const rank = await starterRanks();
    const a = storyCovers(full, model, texts, rank);
    const b = shelfCovers(shelf, model, texts, rank);
    expect(b.map((c) => c.slug)).toEqual(a.map((c) => c.slug));
    for (let i = 0; i < a.length; i++) {
      expect(b[i]!.coverage).toBeCloseTo(a[i]!.coverage, 10);
      expect({ ...b[i], coverage: 0 }).toEqual({ ...a[i], coverage: 0 });
    }
    // And it is much smaller than the stories.
    expect(JSON.stringify(shelf).length).toBeLessThan(JSON.stringify(bundle).length / 5);
  });
});
