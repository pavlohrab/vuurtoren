import type { LearnerModel } from "@app/core";
import { describe, expect, it } from "vitest";
import { coverageReport } from "./coverage.js";
import { fakeAnalyze } from "./test-util.js";

describe("coverageReport", () => {
  it("lists as unknown the words the reader would gloss, guesses from frequency included", async () => {
    const tokens = await fakeAnalyze("vaak zelden ooit huis de");
    const zipf: Record<string, number> = { vaak: 6.5, zelden: 3.0, ooit: 9, huis: 5 };
    for (const t of tokens) t.zipf = zipf[t.text] ?? 5;
    tokens.find((t) => t.text === "de")!.pos = "DET";
    // A new learner: "vaak" is guessed at about 0.64, still a new word on the page (below 0.9);
    // "ooit" at Zipf 9 is guessed above 0.9; "huis" was looked up (evidence, pKnown 0.6).
    const model: LearnerModel = new Map([["huis", { state: "seen", pKnown: 0.6 }]]);
    expect(coverageReport(tokens, model).unknown).toEqual(["vaak", "zelden"]);
  });
});
