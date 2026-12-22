import type { AnalyzedToken } from "@app/core";
import type { NlpClient, PairItem, PairedText } from "@app/nlp-client";
import { describe, expect, it } from "vitest";
import { degradedEntries, resetDegraded } from "./degraded.js";
import { type LivePairsDeps, createLivePairs, englishTokens, pairedEnglish } from "./livePairs.js";
import type { ReadingView } from "./types.js";

const TEXT = "Hallo. Morgen bel ik op.";

function tokens(): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = 0;
  for (const m of TEXT.matchAll(/\p{L}+|[.]/gu)) {
    const word = m[0] !== ".";
    out.push({
      i: out.length,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: word ? "X" : "PUNCT",
      morph: "",
      dep: "",
      head: out.length,
      sent,
      start: m.index,
      end: m.index + m[0].length,
      is_word: word,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 4,
    });
    if (!word) sent += 1;
  }
  out[5]!.particle_of = 3; // op -> bel
  return out;
}

const view = { text: { content: TEXT }, tokens: tokens(), plans: [] } as unknown as ReadingView;

/** /translate/pairs: "bel op" (words 1 and 3 of the sentence) pairs with the 2nd English word. */
function fakeNlp(fail = false) {
  const calls: PairItem[][] = [];
  const client = {
    async pairs(items: PairItem[]): Promise<PairedText[]> {
      calls.push(items);
      if (fail) throw new Error("HTTP 503");
      return items.map((it) => ({
        text: it.text,
        translation: it.translation ?? "Tomorrow I call.",
        source: it.translation ? "given" : "mt",
        english: englishTokens(it.translation ?? "Tomorrow I call."),
        words: [],
        pairs: [{ nl: [1, 3], en: [2], confidence: 0.8 }],
      }));
    },
  } as unknown as NlpClient;
  return { calls, nlp: async () => client };
}

describe("sentencePairs", () => {
  it("sends the sentence's words and separable-verb joins, and maps pairs to token indices", async () => {
    const { calls, nlp } = fakeNlp();
    const pairs = createLivePairs({
      view: async () => view,
      nlp,
    });
    const [s] = await pairs.sentencePairs("t", [1]);
    expect(calls[0]).toEqual([
      {
        text: "Morgen bel ik op.",
        spans: [
          [0, 6],
          [7, 10],
          [11, 13],
          [14, 16],
        ],
        joins: [[3, 1]],
      },
    ]);
    expect(s).toMatchObject({ sent: 1, english: "Tomorrow I call.", source: "offline" });
    expect(s?.pairs[0]?.nl).toEqual([3, 5]); // "bel" and "op" in the whole text
  });

  it("stored AI English shows as ai in side by side", async () => {
    const { calls, nlp } = fakeNlp();
    const pairs = createLivePairs({
      view: async () => view,
      nlp,
      textPairs: async () =>
        new Map([
          [
            1,
            {
              english: "Tomorrow I will call.",
              pairs: [{ nl: [1, 3], en: [3], confidence: 0.9 }],
              source: "ai" as const,
            },
          ],
        ]),
    });
    const [s] = await pairs.sentencePairs("t", [1]);
    expect(s).toMatchObject({ sent: 1, english: "Tomorrow I will call.", source: "ai" });
    expect(s?.pairs[0]?.nl).toEqual([3, 5]);
    expect(calls).toHaveLength(0);
  });

  it("reading never calls a provider", async () => {
    const { calls, nlp } = fakeNlp();
    const deps: LivePairsDeps = {
      view: async () => view,
      nlp,
      textPairs: async () =>
        new Map([[1, { english: "Tomorrow I will call.", pairs: [], source: "ai" as const }]]),
    };
    // No AI dependency exists to pass.
    expect(Object.keys(deps).some((k) => /^ai/i.test(k))).toBe(false);
    const [hallo, s] = await createLivePairs(deps).sentencePairs("t", [0, 1]);
    // Only the sentence without stored English is asked for, and only from the language server.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((it) => it.text)).toEqual(["Hallo."]);
    expect(calls[0]?.[0]?.translation).toBeUndefined();
    expect(hallo).toMatchObject({ source: "offline" });
    expect(s).toMatchObject({ source: "ai" });
  });

  it("without the server a sentence with no stored English has none and is asked again", async () => {
    const down = fakeNlp(true);
    const pairs = createLivePairs({
      view: async () => view,
      nlp: down.nlp,
      alone: async () => true,
    });
    const [s] = await pairs.sentencePairs("t", [1]);
    expect(s).toMatchObject({ english: "", pairs: [], source: "offline", retry: true });
  });

  it("uses a bundled story's English: paired by the server, shown alone without it", async () => {
    const { calls, nlp } = fakeNlp();
    const storyLines = async () => new Map([[1, "Tomorrow I will ring."]]);
    const pairs = createLivePairs({ view: async () => view, nlp, storyLines });
    const [hallo, s] = await pairs.sentencePairs("t", [0, 1]);
    expect(calls[0]?.[1]?.translation).toBe("Tomorrow I will ring.");
    expect(s).toMatchObject({ english: "Tomorrow I will ring.", source: "story" });
    expect(s?.pairs[0]?.nl).toEqual([3, 5]);
    expect(calls[0]?.[0]?.translation).toBeUndefined();
    expect(hallo).toMatchObject({ source: "offline" });

    const down = fakeNlp(true);
    const offline = createLivePairs({ view: async () => view, nlp: down.nlp, storyLines });
    const [t] = await offline.sentencePairs("t", [1]);
    expect(t).toMatchObject({ english: "Tomorrow I will ring.", source: "story", pairs: [] });
  });

  it("takes a story's precomputed pairs without a request, and asks only for the rest", async () => {
    const { calls, nlp } = fakeNlp();
    const pairs = createLivePairs({
      view: async () => view,
      nlp,
      storyPairs: async () =>
        new Map([
          [1, { english: "Tomorrow I ring.", pairs: [{ nl: [1, 3], en: [2], confidence: 0.9 }] }],
        ]),
    });
    const [hallo, s] = await pairs.sentencePairs("t", [0, 1]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((it) => it.text)).toEqual(["Hallo."]);
    expect(hallo).toMatchObject({ sent: 0, source: "offline" });
    // Word indices of the sentence on token indices, like the server's pairs.
    expect(s).toMatchObject({ sent: 1, english: "Tomorrow I ring.", source: "story" });
    expect(s?.pairs).toEqual([{ nl: [3, 5], en: [2], confidence: 0.9 }]);
    expect(s?.englishTokens.map((t) => t.text)).toEqual(["Tomorrow", "I", "ring", "."]);

    // Every sentence precomputed: no request, even with the server down.
    const down = fakeNlp(true);
    const offline = createLivePairs({
      view: async () => view,
      nlp: down.nlp,
      storyPairs: async () => new Map([[1, { english: "Tomorrow I ring.", pairs: [] }]]),
    });
    const [t] = await offline.sentencePairs("t", [1]);
    expect(down.calls).toHaveLength(0);
    expect(t?.retry).toBeUndefined();
  });
});

describe("pairedEnglish", () => {
  const says = (english: string, en: number[], word = 0) =>
    pairedEnglish(
      { english, pairs: [{ nl: [word], en, confidence: 0.9 }] },
      tokens().filter((t) => t.sent === 1),
      word + 2,
    );

  it("shows a contraction as it is written, and never half of one", () => {
    // He | doesn | 't | come: the numbers are the server's and stay as they are.
    expect(englishTokens("He doesn't come.").map((t) => t.text)).toEqual([
      "He",
      "doesn",
      "'t",
      "come",
      ".",
    ]);
    expect(says("He doesn't come.", [1, 2])?.text).toBe("doesn't");
    expect(says("He doesn't come.", [2])).toBeNull();
  });

  it("is no meaning when the words do not belong together", () => {
    expect(says("Peter lives at number three.", [0, 3])).toBeNull();
    // No pair at all: the server may still know.
    expect(pairedEnglish({ english: "Yes.", pairs: [] }, tokens(), 2)).toBeUndefined();
  });
});

describe("a failed pairing", () => {
  const run = async (alone: boolean) => {
    resetDegraded();
    const pairs = createLivePairs({
      view: async () => view,
      nlp: fakeNlp(true).nlp,
      alone: async () => alone,
    });
    await pairs.sentencePairs("t", [1]);
    return degradedEntries().some((e) => e.source === "translate");
  };

  it("is reported", async () => {
    expect(await run(false)).toBe(true);
  });

  it("is not reported in the browser app alone", async () => {
    expect(await run(true)).toBe(false);
  });
});
