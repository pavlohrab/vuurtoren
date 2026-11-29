import { describe, expect, it } from "vitest";
import { findTargets } from "./coverage.js";
import { fakeAnalyze } from "./test-util.js";

describe("findTargets", () => {
  it("finds a split separable verb: belde … op is opbellen (AI1)", async () => {
    const tokens = await fakeAnalyze("Ik belde mijn zus op");
    const belde = tokens.find((t) => t.text === "belde")!;
    belde.lemma = "bellen";
    tokens.find((t) => t.text === "op")!.particle_of = belde.i;
    expect([...findTargets(tokens, ["opbellen"]).keys()]).toEqual(["opbellen"]);
  });

  it("does not take a particle on its own for the verb", async () => {
    const tokens = await fakeAnalyze("Ik belde mijn zus");
    tokens.find((t) => t.text === "belde")!.lemma = "bellen";
    expect(findTargets(tokens, ["opbellen"]).size).toBe(0);
  });
});
