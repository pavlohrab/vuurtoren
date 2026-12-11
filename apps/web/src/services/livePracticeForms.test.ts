import type { AnalyzedToken, LearnerModel } from "@app/core";
import { contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import type { PracticeData } from "@app/nlp-client";
import { describe, expect, it } from "vitest";
import { createLivePractice } from "./livePractice.js";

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
});
