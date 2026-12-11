import { createRng, generate, type AnalyzedToken, type LearnerModel } from "@app/core";
import { contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import type { PracticeData } from "@app/nlp-client";
import { describe, expect, it, vi } from "vitest";
import { createLivePractice } from "./livePractice.js";

// The real observedForms, watched: a second lesson build must not read the texts' forms again.
const seen = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@app/core", async (actual) => {
  const core = await actual<typeof import("@app/core")>();
  return {
    ...core,
    observedForms: (...args: Parameters<typeof core.observedForms>) => {
      seen.calls++;
      return core.observedForms(...args);
    },
  };
});

/** No language server: every practice endpoint gives nothing. */
const offline: PracticeData = {
  forms: async () => ({}),
  sentences: async () => ({}),
  similar: async () => ({}),
  degraded: () => true,
};

type Row = [text: string, lemma: string, pos: string, morph: string, dep: string, head: number];
const PRES = "Number=Sing|Tense=Pres|VerbForm=Fin";

/** Analysed tokens of some sentences (heads relative to the sentence), and the text. */
function analyse(sentences: Row[][]): { content: string; tokens: AnalyzedToken[] } {
  const tokens: AnalyzedToken[] = [];
  let content = "";
  sentences.forEach((rows, sent) => {
    if (content) content += " ";
    const first = tokens.length;
    rows.forEach(([text, lemma, pos, morph, dep, head], k) => {
      if (k > 0 && pos !== "PUNCT") content += " ";
      const start = content.length;
      content += text;
      tokens.push({
        i: first + k,
        text,
        lemma,
        alt_lemmas: [],
        pos,
        morph,
        dep,
        head: first + head,
        sent,
        start,
        end: content.length,
        is_word: pos !== "PUNCT",
        is_propn: false,
        is_num: false,
        particle_of: null,
        zipf: 5,
      });
    });
  });
  return { content, tokens };
}

describe("practice forms without the language server", () => {
  it("fills forms from the learner's texts and the bundled stories, and marks the sentence's person", async () => {
    const repo = await createRepository(await createNodeDriver(":memory:"));
    const text = analyse([
      [
        ["Jij", "jij", "PRON", "", "nsubj", 1],
        ["bakt", "bakken", "VERB", PRES, "ROOT", 1],
        ["elke", "elk", "DET", "", "det", 3],
        ["zondag", "zondag", "NOUN", "Number=Sing", "obl", 1],
        ["brood", "brood", "NOUN", "Number=Sing", "obj", 1],
        [".", ".", "PUNCT", "", "punct", 1],
      ],
    ]);
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Brood",
      lang: "nl",
      source: { kind: "paste" },
      content: text.content,
    });
    await repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(text.content),
      tokens: text.tokens,
      analyzerVersion: "v1",
    });
    const story = analyse([
      [
        ["Ik", "ik", "PRON", "", "nsubj", 1],
        ["ga", "gaan", "VERB", PRES, "ROOT", 1],
        ["naar", "naar", "ADP", "", "case", 3],
        ["school", "school", "NOUN", "Number=Sing", "obl", 1],
        [".", ".", "PUNCT", "", "punct", 1],
      ],
      [
        ["De", "de", "DET", "", "det", 1],
        ["man", "man", "NOUN", "Number=Sing", "nsubj", 2],
        ["loopt", "lopen", "VERB", PRES, "ROOT", 2],
        [".", ".", "PUNCT", "", "punct", 2],
      ],
    ]);
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => (await repo.learnerModel("nl")) as LearnerModel,
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: ["x"], article: undefined }),
      data: offline,
      storyTokens: async () => [story.tokens],
    });
    const { words } = await practice.buildWordData(
      "nl",
      ["bakken", "gaan", "lopen"].map((key) => ({ key, info: null })),
    );
    const by = new Map(words.map((w) => [w.key, w]));
    expect(by.get("bakken")!.forms?.present?.jij).toBe("bakt");
    expect(by.get("gaan")!.forms?.present?.ik).toBe("ga");
    expect(by.get("lopen")!.forms?.present?.hij).toBe("loopt");
    expect(by.get("bakken")!.sentences[0]).toMatchObject({ slot: "present-jij" });
    await repo.close();
  });

  /** A repository with one analysed text, and practice over it with the given story tokens. */
  async function setup(sentences: Row[][], story: AnalyzedToken[]) {
    const repo = await createRepository(await createNodeDriver(":memory:"));
    const text = analyse(sentences);
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Tekst",
      lang: "nl",
      source: { kind: "paste" },
      content: text.content,
    });
    await repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(text.content),
      tokens: text.tokens,
      analyzerVersion: "v1",
    });
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => (await repo.learnerModel("nl")) as LearnerModel,
      // Each word means itself, so no two words share a meaning.
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: "verb", article: null, glosses: [`to ${l}`] }]]),
        ),
      composeGlosses: (_info, entries) => ({
        glosses: entries?.[0]?.glosses ?? [],
        article: undefined,
      }),
      data: offline,
      storyTokens: async () => [story],
    });
    return { repo, practice };
  }

  const jij = (verb: string, lemma: string): Row[] => [
    ["Jij", "jij", "PRON", "", "nsubj", 1],
    [verb, lemma, "VERB", PRES, "ROOT", 1],
    ["elke", "elk", "DET", "", "det", 3],
    ["dag", "dag", "NOUN", "Number=Sing", "obl", 1],
    ["veel", "veel", "ADV", "", "advmod", 1],
    [".", ".", "PUNCT", "", "punct", 1],
  ];

  it("the sentence's person, read from the text, decides the blank's options", async () => {
    // "bakt" is seen as jij and hij; "werkt" and "loopt" only as jij. In a jij sentence they fit.
    const story = analyse([
      [
        ["Hij", "hij", "PRON", "", "nsubj", 1],
        ["bakt", "bakken", "VERB", PRES, "ROOT", 1],
        [".", ".", "PUNCT", "", "punct", 1],
      ],
    ]);
    const { repo, practice } = await setup(
      [jij("bakt", "bakken"), jij("werkt", "werken"), jij("loopt", "lopen")],
      story.tokens,
    );
    const { words } = await practice.buildWordData(
      "nl",
      ["bakken", "werken", "lopen"].map((key) => ({ key, info: null })),
    );
    const bakken = words.find((w) => w.key === "bakken")!;
    const e = generate("cloze-choice", bakken, words, createRng(1))!;
    expect(e.answer).toBe("bakt");
    expect([...e.choices!].sort()).toEqual(["bakt", "loopt", "werkt"]);
    await repo.close();
  });

  it("reads the seen forms once while the texts stay the same", async () => {
    const { repo, practice } = await setup([jij("bakt", "bakken")], []);
    const entries = [{ key: "bakken", info: null }];
    seen.calls = 0;
    await practice.buildWordData("nl", entries);
    await practice.buildWordData("nl", entries);
    expect(seen.calls).toBe(1);
    // A new analysed text makes them be read again.
    const more = analyse([jij("werkt", "werken")]);
    await repo.append({
      type: "TextImported",
      textId: "t2",
      title: "Meer",
      lang: "nl",
      source: { kind: "paste" },
      content: more.content,
    });
    await repo.saveTextAnalysis({
      textId: "t2",
      contentHash: contentHash(more.content),
      tokens: more.tokens,
      analyzerVersion: "v1",
    });
    await practice.buildWordData("nl", entries);
    expect(seen.calls).toBe(2);
    await repo.close();
  });
});
