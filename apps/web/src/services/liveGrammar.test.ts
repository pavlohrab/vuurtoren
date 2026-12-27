import type { AnalyzedToken } from "@app/core";
import { type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { NlpError, type GrammarHit as ServerHit, type NlpClient } from "@app/nlp-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkText } from "./liveTexts.js";
import { GRAMMAR_VERSION, createLiveGrammar, rebaseHits } from "./liveGrammar.js";

/** Tokenizer like the server's: words and full stops, sentences end at a full stop. */
function tokenize(text: string, base = 0, sentBase = 0, iBase = 0): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = sentBase;
  for (const m of text.matchAll(/\p{L}+|[.]/gu)) {
    const word = m[0] !== ".";
    const i = iBase + out.length;
    out.push({
      i,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: word ? "VERB" : "PUNCT",
      morph: "",
      dep: "",
      head: i,
      sent,
      start: base + m.index,
      end: base + m.index + m[0].length,
      is_word: word,
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 4,
    });
    if (!word) sent += 1;
  }
  return out;
}

/** What /grammar says for one chunk: an inversion on the 2nd and 3rd word of each sentence. */
function detect(text: string): ServerHit[] {
  const toks = tokenize(text);
  const hits: ServerHit[] = [];
  for (const sent of new Set(toks.map((t) => t.sent))) {
    const s = toks.filter((t) => t.sent === sent);
    if (s.length < 4) continue;
    hits.push({
      topic: "inversion",
      tokens: [s[1]!.i, s[2]!.i],
      sent,
      sentence: text.slice(s[0]!.start, s[s.length - 1]!.end),
      start: s[0]!.start,
      end: s[s.length - 1]!.end,
      note: `verb «${s[1]!.text}» first`,
    });
  }
  return hits;
}

const TEXT = "Morgen ga ik naar school.\n\nGisteren kocht hij een fiets.";

let repo: VuurtorenRepository;
let grammarCalls: string[][];
let fail: boolean;

const nlp = {
  grammar: vi.fn(async (_lang: string, texts: string[]) => {
    if (fail) throw new Error("NLP service unreachable");
    grammarCalls.push(texts);
    return texts.map(detect);
  }),
  grammarExamples: vi.fn(async (topic: string) => {
    if (fail) throw new Error("NLP service unreachable");
    return topic === "inversion"
      ? [
          {
            text: "Vandaag werkt hij thuis.",
            translation: "Today he works at home.",
            marks: [[8, 13]] as [number, number][],
            note: "verb first",
            source: "tatoeba" as const,
          },
        ]
      : [];
  }),
} as unknown as NlpClient;

async function addText(id: string, content: string) {
  await repo.append({
    type: "TextImported",
    textId: id,
    title: `Text ${id}`,
    lang: "nl",
    source: { kind: "paste" },
    content,
  });
  await repo.append({
    type: "TextAnalyzed",
    textId: id,
    contentHash: contentHash(content),
    tokens: tokenize(content),
  });
}

let pauses: number[];

function grammar(chunk = chunkText, more: Partial<Parameters<typeof createLiveGrammar>[0]> = {}) {
  return createLiveGrammar({
    repo,
    nlp: async () => nlp,
    view: async () => null,
    model: async () => new Map(),
    chunkText: chunk,
    translate: async (s) => new Map(s.map((x) => [x, `EN ${x}`])),
    pause: async (ms) => {
      pauses.push(ms);
    },
    ...more,
  });
}

/** Hits stored by an older app (before GRAMMAR_VERSION was bumped). */
const OLD_HIT = { topic: "inversion", tokens: [1], sent: 0, start: 0, end: 25, note: "old" };
async function storeOldHits(id: string, content: string) {
  await repo.saveTextGrammar({
    textId: id,
    contentHash: contentHash(content),
    version: GRAMMAR_VERSION - 1,
    hits: [OLD_HIT],
  });
}

beforeEach(async () => {
  repo = await createRepository(await createNodeDriver());
  grammarCalls = [];
  pauses = [];
  fail = false;
  vi.clearAllMocks();
});
afterEach(async () => {
  await repo.close();
});

describe("live grammar", () => {
  it("keeps one synced setting per practised topic", async () => {
    const g = grammar();
    expect(await g.practisedTopics()).toEqual([]);
    await g.markTopicPractised("de-het");
    await g.markTopicPractised("inversion");
    expect(typeof (await repo.setting<number>("grammar.practised.de-het"))).toBe("number");
    expect((await grammar().practisedTopics()).sort()).toEqual(["de-het", "inversion"]);
  });

  it("detects once, stores the hits with the analysis and reuses them", async () => {
    await addText("t1", TEXT);
    const g = grammar();
    const hits = await g.textGrammar("t1");
    expect(hits.map((h) => h.note)).toEqual(["verb «ga» first", "verb «kocht» first"]);
    expect(await repo.textGrammar("t1")).toMatchObject({ version: 2, hits });
    // A second service instance (a reload) reads the stored hits: no new request.
    expect(await grammar().textGrammar("t1")).toEqual(hits);
    expect(grammarCalls).toHaveLength(1);
    // Hits are stored without the sentence text (it is part of the content).
    expect(Object.keys(hits[0]!)).not.toContain("sentence");
  });

  it("hits stored at version 1 are detected again", async () => {
    await addText("t1", TEXT);
    await repo.saveTextGrammar({
      textId: "t1",
      contentHash: contentHash(TEXT),
      version: 1,
      hits: [],
    });
    const hits = await grammar().textGrammar("t1");
    expect(hits).toHaveLength(2);
    expect(grammarCalls).toHaveLength(1);
    expect(await repo.textGrammar("t1")).toMatchObject({ version: GRAMMAR_VERSION, hits });
  });

  it("rebases chunked hits onto the whole text", async () => {
    await addText("t1", TEXT);
    // Force two chunks (one per paragraph).
    const hits = await grammar((text) => chunkText(text, 30)).textGrammar("t1");
    expect(grammarCalls[0]).toHaveLength(2);
    const tokens = (await repo.getText("t1"))!.tokens!;
    expect(hits.map((h) => h.tokens.map((i) => tokens[i]!.text))).toEqual([
      ["ga", "ik"],
      ["kocht", "hij"],
    ]);
    expect(hits[1]!.sent).toBe(1);
    expect(TEXT.slice(hits[1]!.start, hits[1]!.end)).toBe("Gisteren kocht hij een fiets.");
  });

  it("drops hits whose tokens do not match the stored analysis", () => {
    const tokens = tokenize("Morgen ga ik.");
    const chunk = [{ start: 0, text: "Morgen ga ik." }];
    const bad = [
      [
        { topic: "x", tokens: [1, 2], sent: 0, start: 0, end: 13, note: "ok" },
        { topic: "x", tokens: [9], sent: 0, start: 0, end: 13, note: "out of range" },
        { topic: "x", tokens: [1], sent: 0, start: 10, end: 13, note: "outside sentence" },
      ],
    ];
    expect(rebaseHits(chunk, bad, tokens).map((h) => h.note)).toEqual(["ok"]);
  });

  it("counts topics over the library and reports texts it could not check", async () => {
    await addText("t1", TEXT);
    await addText("t2", "Daarom blijft zij thuis vandaag.");
    const g = grammar();
    expect(await g.grammarOverview()).toEqual({
      counts: { inversion: 3 },
      textCounts: { inversion: 2 },
      texts: 2,
      missing: 0,
    });
    await addText("t3", "Nu werkt het niet goed.");
    fail = true;
    const o = await g.grammarOverview();
    expect(o.texts).toBe(2);
    expect(o.missing).toBe(1);
  });

  /** The repository, with every call counted by method name. */
  function counted() {
    const calls: Record<string, number> = {};
    const proxy = new Proxy(repo, {
      get(target, name) {
        const value = Reflect.get(target, name) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          calls[String(name)] = (calls[String(name)] ?? 0) + 1;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    return { calls, repo: proxy };
  }

  /** Ten texts with two sentences each, all different, their grammar stored; t10 is newest. */
  async function tenTexts() {
    for (const [k, w] of [..."abcdefghij"].entries()) {
      const id = `t${String(k + 1).padStart(2, "0")}`;
      await addText(id, `Morgen ga ik naar ${w}. Gisteren kocht hij een ${w}.`);
      await grammar().textGrammar(id);
    }
  }

  it("reads only the topics of all texts, in one call, for the overview", async () => {
    await tenTexts();
    const c = counted();
    expect(await grammar(chunkText, { repo: c.repo }).grammarOverview()).toEqual({
      counts: { inversion: 20 },
      textCounts: { inversion: 10 },
      texts: 10,
      missing: 0,
    });
    expect(c.calls).toEqual({ listTexts: 1, allTextGrammarTopics: 1 });
  });

  it("counts older grammar as it is, and a text in which none was found, without the server", async () => {
    await addText("t1", TEXT);
    await grammar().textGrammar("t1");
    const { hits } = (await repo.textGrammar("t1"))!;
    const save = (textId: string, content: string, version: number, found: typeof hits) =>
      repo.saveTextGrammar({ textId, contentHash: contentHash(content), version, hits: found });
    await save("t1", TEXT, GRAMMAR_VERSION - 1, hits);
    await addText("t2", "Nu werkt het niet goed.");
    await save("t2", "Nu werkt het niet goed.", GRAMMAR_VERSION, []);
    fail = true;
    const c = counted();
    expect(await grammar(chunkText, { repo: c.repo }).grammarOverview()).toEqual({
      counts: { inversion: 2 },
      textCounts: { inversion: 1 },
      texts: 2,
      missing: 0,
    });
    expect(c.calls).toEqual({ listTexts: 1, allTextGrammarTopics: 1 });
  });

  it("stops reading at the text where a topic has enough sentences", async () => {
    await tenTexts();
    const c = counted();
    const ex = await grammar(chunkText, { repo: c.repo }).grammarExamples(["inversion"], {
      limit: 3,
    });
    expect(ex.library.map((e) => e.sentence)).toEqual([
      "Morgen ga ik naar j.",
      "Gisteren kocht hij een j.",
      "Morgen ga ik naar i.",
    ]);
    expect(c.calls).toEqual({ listTexts: 1, textGrammar: 2, getText: 2 });
  });

  it("keeps its results with a text that has no grammar stored and the server down", async () => {
    await addText("t1", TEXT);
    await grammar().textGrammar("t1");
    await addText("t2", "Nu werkt het niet goed.");
    fail = true;
    const g = grammar();
    expect(await g.grammarOverview()).toEqual({
      counts: { inversion: 2 },
      textCounts: { inversion: 1 },
      texts: 1,
      missing: 1,
    });
    expect((await g.grammarExamples(["inversion"])).library.map((e) => e.sentence)).toEqual([
      "Morgen ga ik naar school.",
      "Gisteren kocht hij een fiets.",
    ]);
  });

  it("gives library examples first, then Tatoeba, and degrades without the server", async () => {
    await addText("t1", TEXT);
    const g = grammar();
    const ex = await g.grammarExamples(["inversion"]);
    expect(ex.library.map((e) => e.sentence)).toEqual([
      "Morgen ga ik naar school.",
      "Gisteren kocht hij een fiets.",
    ]);
    expect(ex.library[0]).toMatchObject({
      textId: "t1",
      title: "Text t1",
      marks: [
        [7, 9],
        [10, 12],
      ],
    });
    expect(ex.tatoeba.map((e) => e.text)).toEqual(["Vandaag werkt hij thuis."]);
    expect(ex.tatoebaUnavailable).toBe(false);

    fail = true;
    const down = await g.grammarExamples(["inversion"]);
    expect(down.library).toHaveLength(2); // stored hits still work
    expect(down.tatoeba).toEqual([]);
    expect(down.tatoebaUnavailable).toBe(true);
  });

  it("collects topic material: hit sentences (translated) and their words", async () => {
    await addText("t1", TEXT);
    const m = await grammar().topicMaterial(["inversion"]);
    expect(m.sentences.map((s) => [s.source, s.text, s.key])).toEqual([
      ["text", "Morgen ga ik naar school.", "ga"],
      ["text", "Gisteren kocht hij een fiets.", "kocht"],
      ["tatoeba", "Vandaag werkt hij thuis.", "werkt"],
    ]);
    expect(m.sentences[0]?.translation).toBe("EN Morgen ga ik naar school.");
    expect(m.words.map((w) => w.lemma)).toEqual(["ga", "ik", "kocht", "hij"]);
    expect(m.words[0]?.sentence).toMatchObject({
      text: "Morgen ga ik naar school.",
      target: [7, 9],
    });
  });

  it("the key of a Tatoeba sentence is its marked word in lower case", async () => {
    const server = {
      grammarExamples: vi.fn(async () => [
        {
          text: "In de zomer werkt hij thuis.",
          translation: "In summer he works at home.",
          marks: [[0, 2]] as [number, number][],
          note: "a preposition",
          source: "tatoeba" as const,
        },
      ]),
    } as unknown as NlpClient;
    const m = await grammar(chunkText, { nlp: async () => server }).topicMaterial(["prepositions"]);
    expect(m.sentences.map((s) => [s.source, s.key])).toEqual([["tatoeba", "in"]]);
  });

  it("asks again for 10 when the server allows only 10", async () => {
    const asked: number[] = [];
    const older = {
      grammarExamples: vi.fn(async (_topic: string, limit: number) => {
        asked.push(limit);
        if (limit > 10) throw new NlpError("limit too high", 422);
        return Array.from({ length: limit }, (_, i) => ({
          text: `Vandaag werkt hij ${i}.`,
          translation: `Today he works ${i}.`,
          marks: [[8, 13]] as [number, number][],
          note: "verb first",
          source: "tatoeba" as const,
        }));
      }),
    } as unknown as NlpClient;
    const m = await grammar(chunkText, { nlp: async () => older }).topicMaterial(["inversion"]);
    expect(asked).toEqual([400, 40, 10]);
    expect(m.sentences.filter((s) => s.source === "tatoeba")).toHaveLength(10);
  });

  it("topic material says when the server that prepares texts can't be reached", async () => {
    const down = (status: number | null) =>
      ({
        url: "http://down",
        grammarExamples: vi.fn(async () => {
          throw new NlpError("NLP service unreachable at http://down", status);
        }),
      }) as unknown as NlpClient;
    const m = await grammar(chunkText, { nlp: async () => down(null) }).topicMaterial([
      "inversion",
    ]);
    expect(m.unreachable).toBe(true);
    // It answered and refused: not an outage.
    const refused = await grammar(chunkText, { nlp: async () => down(400) }).topicMaterial([
      "inversion",
    ]);
    expect(refused.unreachable).toBeUndefined();
    // No server is expected here (the browser app alone, a phone without one): not an outage.
    const alone = await grammar(chunkText, {
      nlp: async () => down(null),
      noServer: async () => true,
    }).topicMaterial(["inversion"]);
    expect(alone.unreachable).toBeUndefined();
  });

  it("remembers that a server allows only 10", async () => {
    const asked: number[] = [];
    const older = {
      url: "http://old",
      grammarExamples: vi.fn(async (_topic: string, limit: number) => {
        asked.push(limit);
        if (limit > 10) throw new NlpError("limit too high", 422);
        return [];
      }),
    } as unknown as NlpClient;
    const g = grammar(chunkText, { nlp: async () => older });
    await g.topicMaterial(["inversion"]);
    await g.topicMaterial(["negation"]);
    expect(asked).toEqual([400, 40, 10, 10]);
    // Another server (a new address): asked for 400 again.
    const newer = {
      url: "http://new",
      grammarExamples: vi.fn(async () => []),
    } as unknown as NlpClient;
    let client = older;
    const h = grammar(chunkText, { nlp: async () => client });
    await h.topicMaterial(["inversion"]);
    client = newer;
    await h.topicMaterial(["inversion"]);
    expect(newer.grammarExamples).toHaveBeenCalledWith("inversion", 400);
  });

  /** A server that answers 422 above `serverLimit`, with that many examples a topic. */
  function limited(url: string, serverLimit: number) {
    const limits: number[] = [];
    const client = {
      url,
      grammarExamples: vi.fn(async (topic: string, limit: number) => {
        limits.push(limit);
        if (limit > serverLimit) throw new NlpError("limit too high", 422);
        return Array.from({ length: limit }, (_, i) => ({
          text: `${topic} zin ${i} hier.`,
          translation: `${topic} ${i}`,
          marks: [[0, 2]] as [number, number][],
          note: "n",
          source: "tatoeba" as const,
        }));
      }),
    } as unknown as NlpClient;
    return { client, limits };
  }

  it("asks for 400, then 40, then 10", async () => {
    const { client, limits } = limited("http://a", 40);
    const g = grammar(chunkText, { nlp: async () => client });
    expect((await g.topicMaterial(["negation"])).sentences).toHaveLength(40);
    await g.topicMaterial(["modal-verbs"]);
    expect(limits).toEqual([400, 40, 40]);
  });

  it("forgets the number that worked once the learner connects to another server", async () => {
    const a = limited("http://a", 40);
    const b = limited("http://b", 400);
    let client = a.client;
    const g = grammar(chunkText, { nlp: async () => client });
    await g.topicMaterial(["negation"]);
    client = b.client;
    expect((await g.topicMaterial(["negation"])).sentences).toHaveLength(400);
    client = a.client;
    await g.topicMaterial(["negation"]);
    expect(a.limits).toEqual([400, 40, 400, 40]);
    expect(b.limits).toEqual([400]);
  });

  it("says how many examples the server has, and nothing when it did not answer", async () => {
    const at = (n: number) =>
      grammar(chunkText, {
        nlp: async () =>
          ({
            grammarExamples: async () =>
              Array.from({ length: n }, (_, i) => ({
                text: `zin ${i}`,
                translation: "",
                marks: [[0, 3]] as [number, number][],
                note: "",
                source: "tatoeba" as const,
              })),
          }) as unknown as NlpClient,
      }).topicMaterial(["negation"], 10);
    expect((await at(6)).server).toEqual({ count: 6, capped: false });
    expect((await at(10)).server).toEqual({ count: 10, capped: true });
    fail = true;
    expect((await grammar().topicMaterial(["negation"])).server).toBeUndefined();
  });

  it("puts the learner's sentences not used lately first, within the 40 it takes", async () => {
    const lines = Array.from({ length: 45 }, (_, i) => `Morgen ga ik naar ${"a".repeat(i + 1)}.`);
    await addText("many", lines.join("\n\n"));
    const used = new Set(lines.slice(0, 10));
    const m = await grammar().topicMaterial(["inversion"], 10, (s) => used.has(s));
    const texts = m.sentences.filter((s) => s.source === "text").map((s) => s.text);
    expect(texts).toHaveLength(40);
    expect(texts.slice(0, 35).filter((t) => used.has(t))).toEqual([]);
  });

  it("asks the server for as many examples as the caller wants", async () => {
    const asked: number[] = [];
    const client = {
      grammarExamples: vi.fn(async (_topic: string, limit: number) => {
        asked.push(limit);
        return [];
      }),
    } as unknown as NlpClient;
    await grammar(chunkText, { nlp: async () => client }).topicMaterial(["inversion"], 10);
    expect(asked).toEqual([10]);
  });

  it("topics that share a detector ask the server once while the answer is on its way", async () => {
    const asked: string[] = [];
    const client = {
      grammarExamples: vi.fn(async (topic: string, limit: number) => {
        asked.push(`${topic}:${limit}`);
        await new Promise((r) => setTimeout(r, 5));
        return [];
      }),
    } as unknown as NlpClient;
    const g = grammar(chunkText, { nlp: async () => client });
    await Promise.all([g.topicMaterial(["inversion"], 10), g.topicMaterial(["inversion"], 10)]);
    expect(asked).toEqual(["inversion:10"]);
    // Once answered, a later check asks again (the server's cache may have grown).
    await g.topicMaterial(["inversion"], 10);
    expect(asked).toEqual(["inversion:10", "inversion:10"]);
  });

  it("a story sentence keeps the story's English; machine English is marked", async () => {
    await addText("t1", TEXT);
    const translate = vi.fn(async (s: string[]) => new Map(s.map((x) => [x, `EN ${x}`])));
    // Text t1 as a bundled story with English for its first sentence only.
    const storyLines = vi.fn(async () => new Map([[0, "Tomorrow I am going to school."]]));
    const m = await grammar(chunkText, { translate, storyLines }).topicMaterial(["inversion"]);
    expect(m.sentences.map((s) => [s.text, s.translation, s.machineEnglish])).toEqual([
      ["Morgen ga ik naar school.", "Tomorrow I am going to school.", undefined],
      ["Gisteren kocht hij een fiets.", "EN Gisteren kocht hij een fiets.", true],
      ["Vandaag werkt hij thuis.", "Today he works at home.", undefined],
    ]);
    expect(translate).toHaveBeenCalledWith(["Gisteren kocht hij een fiets."]);
    // The word kinds keep the English too.
    expect(m.words[0]?.sentence.translation).toBe("Tomorrow I am going to school.");
  });

  describe("a bundled story below a newer text that has no grammar, without the server", () => {
    const STORY = "Daarom blijft zij thuis vandaag.";
    const HIT = { topic: "inversion", tokens: [1, 2], sent: 0, start: 0, end: 32, note: "story" };
    const story = () =>
      grammar(chunkText, { storyGrammar: async (t) => (t.id === "story" ? [HIT] : null) });
    beforeEach(async () => {
      await addText("story", STORY);
      const at = Date.now();
      // The newest text comes first, so the two may not share a millisecond.
      await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(at), { interval: 1 });
      await addText("own", TEXT);
      expect((await repo.listTexts()).map((t) => t.id)).toEqual(["own", "story"]);
      fail = true;
    });

    it("still gives its sentences, and only the other text counts as missing", async () => {
      const m = await story().topicMaterial(["inversion"]);
      expect(m.sentences.map((s) => s.text)).toEqual([STORY]);
      expect(await story().grammarOverview()).toMatchObject({ texts: 1, missing: 1 });
      expect(nlp.grammar).toHaveBeenCalledTimes(2);
    });

    it("still gets its grammar in the background round", async () => {
      expect(await story().fillGrammar()).toBe(1);
      expect((await repo.textGrammar("story"))?.hits).toEqual([HIT]);
      expect(await repo.textGrammar("own")).toBeNull();
      expect(nlp.grammar).toHaveBeenCalledTimes(1);
    });
  });

  it("keeps showing older hits when the newer ones cannot be made (no language server)", async () => {
    await addText("t1", TEXT);
    await storeOldHits("t1", TEXT);
    fail = true;
    expect(await grammar().textGrammar("t1")).toEqual([OLD_HIT]);
    expect(await repo.textGrammar("t1")).toMatchObject({ version: GRAMMAR_VERSION - 1 });
  });

  it("gives a text's stored hits of any version without asking the server", async () => {
    await addText("t1", TEXT);
    const g = grammar();
    expect(await g.storedGrammar("t1")).toBeNull();
    await storeOldHits("t1", TEXT);
    expect(await g.storedGrammar("t1")).toEqual([OLD_HIT]);
    expect(grammarCalls).toHaveLength(0);
  });

  it("the overview counts older hits as they are and does not wait for new ones", async () => {
    await addText("t1", TEXT);
    await storeOldHits("t1", TEXT);
    const o = await grammar().grammarOverview();
    expect(o).toEqual({
      counts: { inversion: 1 },
      textCounts: { inversion: 1 },
      texts: 1,
      missing: 0,
    });
    expect(grammarCalls).toHaveLength(0);
  });

  it("fills older hits in the background with a pause after each text, each text once", async () => {
    await addText("t1", TEXT);
    await addText("t2", "Daarom blijft zij thuis vandaag.");
    await storeOldHits("t1", TEXT);
    await storeOldHits("t2", "Daarom blijft zij thuis vandaag.");
    const g = grammar();
    // Two rounds at once (a timer firing during a long round) do not detect a text twice.
    const [a, b] = await Promise.all([g.fillGrammar(), g.fillGrammar()]);
    expect(a + b).toBe(2);
    expect(grammarCalls).toHaveLength(2);
    expect(pauses).toHaveLength(2);
    expect(pauses.every((ms) => ms >= 1000)).toBe(true);
    expect((await repo.textGrammar("t2"))?.version).toBe(GRAMMAR_VERSION);
    expect(await g.fillGrammar()).toBe(0);
  });

  it("the opened text goes first: the background round waits for it and does not repeat it", async () => {
    await addText("t1", TEXT);
    await addText("t2", "Daarom blijft zij thuis vandaag.");
    await storeOldHits("t1", TEXT);
    await storeOldHits("t2", "Daarom blijft zij thuis vandaag.");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const grammarMock = vi.mocked(nlp.grammar);
    const plain = grammarMock.getMockImplementation()!;
    grammarMock.mockImplementation(async (lang, texts) => {
      if (texts[0]?.startsWith("Morgen")) await held;
      return plain(lang, texts);
    });
    try {
      const g = grammar();
      const opened = g.textGrammar("t1");
      const round = g.fillGrammar();
      await new Promise((r) => setTimeout(r, 50));
      // While the opened text is being detected, the round sends nothing.
      expect(grammarCalls).toEqual([]);
      release();
      await Promise.all([opened, round]);
      expect(grammarCalls.map((c) => c[0])).toEqual([TEXT, "Daarom blijft zij thuis vandaag."]);
    } finally {
      grammarMock.mockImplementation(plain);
    }
  });
});

describe("grammar scores", () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;

  const answered = (at: number, correct: boolean, more: { topic?: string; fromTopic?: true }) =>
    repo.append({
      type: "ExerciseAnswered",
      lang: "nl",
      key: "opbellen",
      skill: "form",
      kind: "separable",
      grade: correct ? "good" : "again",
      correct,
      ms: 1000,
      at,
      ...(more.fromTopic ? {} : { state: { elo: 1000, n: 1 } as never }),
      ...more,
    });

  /** `of` answers on a topic page, the wrong ones first. */
  async function topicAnswers(topic: string, right: number, of: number, at: number) {
    for (let i = 0; i < of; i++)
      await answered(at + i, i >= of - right, { topic, fromTopic: true });
  }

  it("scores a topic from topic answers and old lesson answers alike", async () => {
    const now = Date.now();
    await topicAnswers("separable-verbs", 11, 16, now - 2 * HOUR);
    // A lesson answer of an older app names no topic: its kind does.
    await answered(now - HOUR, true, {});
    expect((await grammar().grammarScores())["separable-verbs"]).toMatchObject({
      answers: 17,
      right: 12,
      state: "in-progress",
    });
  });

  it("says when a mastered topic is due for a refresh", async () => {
    await topicAnswers("de-het", 10, 10, Date.now() - 40 * DAY);
    expect((await grammar().grammarScores())["de-het"]).toMatchObject({
      state: "mastered",
      refreshDue: true,
    });
  });

  it("leaves a topic with no answers out", async () => {
    expect(await grammar().grammarScores()).toEqual({});
  });
});
