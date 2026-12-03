import { describe, expect, it } from "vitest";
import { buildStoryPrompt, estimateStoryTokens, generateStory, parseStory } from "./story.js";
import { fakeAnalyze, fakeProvider, modelOf } from "./test-util.js";

const model = modelOf(["ik", "ga", "naar", "de", "markt", "en", "koop", "brood", "een", "bij"]);
const setup = {
  topic: "de markt",
  length: "short" as const,
  vocabEstimate: 900,
  knownLemmas: ["ik", "ga", "markt"],
  targetWords: ["kraam"],
};
const story = (text: string, title = "Op de markt") =>
  JSON.stringify({ title, text, used_targets: ["kraam"] });

describe("story prompt and parsing", () => {
  it("starts with the request block, then the writer's rules and the JSON contract (AI2)", () => {
    const p = buildStoryPrompt({
      ...setup,
      style: "dialogue",
      grammar: { title: "Inversion", summary: "verb second" },
    }).cached;
    expect(p.startsWith("<request>\nFormat: dialogue\nTopic: de markt")).toBe(true);
    expect(p).toContain("Approximate length: 150 words");
    expect(p).toContain("Estimated vocabulary size: 900");
    expect(p).toContain("Learner vocabulary: ik, ga, markt");
    expect(p).toContain("Practice words: kraam");
    expect(p).toContain("Grammar to practise: Inversion (verb second)");
    expect(p).toContain("Ze probeert hem op te bellen.");
    expect(p).toContain('"used_targets"');
  });
  it("leaves the topic to the model, gives the shares, and passes the learner's note", () => {
    const p = buildStoryPrompt({
      ...setup,
      topic: "",
      mix: { learning: 0.2, fresh: 0.1 },
      notes: "Maak het grappig",
    }).cached;
    expect(p).toContain("Topic: \n");
    expect(p).toContain("If the topic is empty, choose a\nconcrete situation");
    expect(p).toContain("Suggested share of practice-word occurrences: 20%");
    expect(p).toContain("Suggested share of new-word occurrences: 10%");
    expect(p).toContain("Learner's notes: Maak het grappig");
    expect(buildStoryPrompt(setup).cached).toContain("new-word occurrences: 0% (no new words)");
  });

  it("falls back to the raw text and the topic as title on invalid JSON", () => {
    expect(parseStory("Ik ga naar de markt.", "markt")).toEqual({
      ok: false,
      title: "markt",
      text: "Ik ga naar de markt.",
      usedTargets: [],
    });
  });
  it("estimates more tokens for longer stories", () => {
    const s = estimateStoryTokens({ length: "short", knownLemmas: setup.knownLemmas });
    const l = estimateStoryTokens({ length: "long", knownLemmas: setup.knownLemmas });
    expect(l.output).toBeGreaterThan(s.output);
    // Check the Dutch is one more call: it counts (JR5).
    const c = estimateStoryTokens({
      length: "short",
      knownLemmas: setup.knownLemmas,
      checkDutch: true,
    });
    expect(c.input).toBeGreaterThan(s.input);
    expect(c.output).toBeGreaterThan(s.output);
  });
});

describe("generateStory", () => {
  it("accepts a covered story in one call and confirms the target word in the text", async () => {
    const p = fakeProvider([story("Ik ga naar de markt en koop brood bij een kraam")]);
    const steps: string[] = [];
    const r = await generateStory(
      { provider: p, analyze: fakeAnalyze, model, onProgress: (s) => steps.push(s) },
      setup,
    );
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]!.json).toBe(true);
    expect(r).toMatchObject({
      title: "Op de markt",
      coverage: 1,
      rewritten: false,
      foundTargets: ["kraam"],
      missingTargets: [],
      parseFailed: false,
    });
    expect(steps).toEqual(["writing", "checking"]);
  });

  it("rewrites ONCE naming the offending words and keeps a better rewrite", async () => {
    const p = fakeProvider([
      story("Ik flaneer naar de markt en aanschaf brood bij een kraam"),
      story("Ik ga naar de markt en koop brood bij een kraam"),
    ]);
    const r = await generateStory(
      { provider: p, analyze: fakeAnalyze, model, threshold: 0.95 },
      setup,
    );
    expect(p.calls).toHaveLength(2);
    const ask = p.calls[1]!.messages.at(-1)!.content;
    expect(ask).toContain("flaneer");
    expect(ask).toContain("aanschaf");
    expect(ask).not.toContain("kraam,");
    expect(r.rewritten).toBe(true);
    expect(r.coverage).toBe(1);
    expect(r.text).toContain("koop");
  });

  it("keeps the first text when the rewrite is worse, and never asks a third time", async () => {
    const p = fakeProvider([
      story("Ik flaneer naar de markt en koop brood"),
      story("Wij flaneren vandaag langzaam richting marktplein"),
    ]);
    const r = await generateStory({ provider: p, analyze: fakeAnalyze, model }, setup);
    expect(p.calls).toHaveLength(2);
    expect(r.rewritten).toBe(true);
    expect(r.text).toContain("Ik flaneer");
    expect(r.unknown).toEqual(["flaneer"]);
  });

  it("a missing target word alone asks for the one rewrite (AI1), and says so if it stays missing", async () => {
    const p = fakeProvider([
      story("Ik ga naar de markt en koop brood"),
      story("Ik ga naar de markt en koop een brood"),
    ]);
    const r = await generateStory({ provider: p, analyze: fakeAnalyze, model }, setup);
    expect(p.calls).toHaveLength(2);
    expect(JSON.stringify(p.calls[1])).toContain("left out these target words: kraam");
    expect(r.claimedTargets).toEqual(["kraam"]);
    expect(r.foundTargets).toEqual([]);
    expect(r.missingTargets).toEqual(["kraam"]);
  });

  it("keeps the rewrite that brings the target word in", async () => {
    const p = fakeProvider([
      story("Ik ga naar de markt en koop brood"),
      story("Ik ga naar de markt en koop brood bij een kraam"),
    ]);
    const r = await generateStory(
      { provider: p, analyze: fakeAnalyze, model: modelOf([...model.keys(), "kraam"]) },
      setup,
    );
    expect(r.rewritten).toBe(true);
    expect(r.foundTargets).toEqual(["kraam"]);
    expect(r.text).toContain("kraam");
  });

  it("keeps the raw answer without a rewrite when the JSON is invalid", async () => {
    const p = fakeProvider(["Ik flaneer naar de markt."]);
    const r = await generateStory({ provider: p, analyze: fakeAnalyze, model }, setup);
    expect(p.calls).toHaveLength(1);
    expect(r).toMatchObject({ parseFailed: true, title: "de markt", rewritten: false });
    expect(r.text).toBe("Ik flaneer naar de markt.");
  });

  it("skips the checks when the language server is down", async () => {
    const p = fakeProvider([story("Ik flaneer naar de markt")]);
    const r = await generateStory(
      { provider: p, analyze: () => Promise.reject(new Error("503")), model },
      setup,
    );
    expect(p.calls).toHaveLength(1);
    expect(r.coverage).toBeNull();
    expect(r.foundTargets).toBeNull();
    expect(r.missingTargets).toEqual([]);
  });

  it("Check the Dutch applies the editor's exact edits and keeps them when the checks hold (AI3)", async () => {
    const editor = JSON.stringify({
      status: "edit",
      edits: [{ original: "koop brood", replacement: "koop een brood", reason: "article" }],
    });
    const p = fakeProvider([story("Ik ga naar de markt en koop brood bij de kraam"), editor]);
    const r = await generateStory(
      { provider: p, analyze: fakeAnalyze, model: modelOf([...model.keys(), "kraam"]) },
      { ...setup, checkDutch: true },
    );
    expect(p.calls).toHaveLength(2);
    expect(r.edits).toBe(1);
    expect(r.text).toBe("Ik ga naar de markt en koop een brood bij de kraam");
  });

  it("a rewrite_needed from the editor gets one rewrite with what it found (AI3b)", async () => {
    const editor = JSON.stringify({
      status: "rewrite_needed",
      edits: [],
      remaining_issues: ["The ending doesn't follow from the story."],
    });
    const p = fakeProvider([
      story("Ik ga naar de markt en koop brood bij de kraam"),
      editor,
      story("Ik ga naar de markt en koop brood bij een kraam"),
    ]);
    const steps: string[] = [];
    const r = await generateStory(
      {
        provider: p,
        analyze: fakeAnalyze,
        model: modelOf([...model.keys(), "kraam"]),
        onProgress: (s) => steps.push(s),
      },
      { ...setup, checkDutch: true },
    );
    expect(p.calls).toHaveLength(3);
    const ask = p.calls[2]!.messages.at(-1)!.content;
    expect(ask).toContain("The ending doesn't follow from the story.");
    expect(r).toMatchObject({ revised: true, rewritten: true, edits: 0 });
    expect(r.text).toBe("Ik ga naar de markt en koop brood bij een kraam");
    expect(steps).toEqual(["writing", "checking", "editing", "rewriting"]);
  });

  it("buildStoryPrompt puts extraRules in the uncached part", () => {
    const plain = buildStoryPrompt(setup);
    const withRules = buildStoryPrompt({ ...setup, extraRules: "ONLY FACTS" });
    expect(withRules.extra).toBe("ONLY FACTS");
    expect(withRules.cached).toBe(plain.cached);
    expect(plain.extra).toBeUndefined();
  });

  it("the editor gets extraRules too", async () => {
    const p = fakeProvider([
      story("Ik ga naar de markt en koop brood bij de kraam"),
      JSON.stringify({ status: "pass", edits: [] }),
    ]);
    await generateStory(
      { provider: p, analyze: fakeAnalyze, model: modelOf([...model.keys(), "kraam"]) },
      { ...setup, checkDutch: true, extraRules: "ONLY FACTS" },
    );
    const sys = p.calls[1]!.system;
    const text = typeof sys === "string" ? sys : `${sys.cached}${sys.extra ?? ""}`;
    expect(text).toContain("ONLY FACTS");
  });

  it("without Check the Dutch there is no second call", async () => {
    const p = fakeProvider([story("Ik ga naar de markt en koop brood bij de kraam")]);
    const r = await generateStory(
      { provider: p, analyze: fakeAnalyze, model: modelOf([...model.keys(), "kraam"]) },
      setup,
    );
    expect(p.calls).toHaveLength(1);
    expect(r.edits).toBe(0);
  });
});
