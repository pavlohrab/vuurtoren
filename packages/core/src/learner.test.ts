import { describe, expect, it } from "vitest";
import { buildLearnerModel, summarizeModel, wordKnowledge, type LearnerModel } from "./learner.js";
import type { WordKnowledge } from "./memory.js";

describe("buildLearnerModel", () => {
  it("merges cards per lemma and skips empty keys", () => {
    const model = buildLearnerModel([
      { key: "fiets", memory: { intervalDays: 3 } },
      { key: "fiets", memory: { intervalDays: 40 } },
      { key: "huis", memory: { intervalDays: 0, isNew: true } },
      { key: "", memory: { intervalDays: 100 } },
    ]);
    expect(model.get("fiets")?.state).toBe("known");
    expect(model.get("huis")?.state).toBe("unknown");
    expect(model.size).toBe(2);
    expect(summarizeModel(model)).toMatchObject({ known: 1, unknown: 1 });
  });

  it("counts a word once, whatever number of meanings it has", () => {
    const k = { state: "known", pKnown: 0.9 } as const;
    const l = { state: "learning", pKnown: 0.5 } as const;
    const model: LearnerModel = new Map<string, WordKnowledge>([
      ["houden", k],
      ["houden~love", l],
      ["bank", { ...l, fromMeaning: true }],
      ["bank~bench", l],
    ]);
    expect(summarizeModel(model)).toMatchObject({ known: 1, learning: 1 });
  });

  it("takes the strongest meaning for a word: known beats learning", () => {
    const k = { state: "known", pKnown: 0.9 } as const;
    const l = { state: "learning", pKnown: 0.5 } as const;
    const model: LearnerModel = new Map<string, WordKnowledge>([
      ["houden", l],
      ["houden~love", k],
    ]);
    expect(summarizeModel(model)).toMatchObject({ known: 1, learning: 0 });
  });

  it("keeps a word the learner ignored ignored", () => {
    const model: LearnerModel = new Map<string, WordKnowledge>([
      ["houden", { state: "ignored", pKnown: 1 } as const],
      ["houden~love", { state: "known", pKnown: 0.9 } as const],
    ]);
    expect(summarizeModel(model)).toMatchObject({ known: 0, ignored: 1 });
  });

  it("wordKnowledge reads a word as its strongest meaning", () => {
    const model: LearnerModel = new Map<string, WordKnowledge>([
      ["houden", { state: "learning", pKnown: 0.5 } as const],
      ["houden~love", { state: "known", pKnown: 0.9 } as const],
    ]);
    expect(wordKnowledge(model).get("houden")?.state).toBe("known");
    expect(wordKnowledge(model).size).toBe(1);
  });
});
