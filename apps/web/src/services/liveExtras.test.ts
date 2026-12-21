import type { AnalyzedToken } from "@app/core";
import { type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import type { AlignItem, AlignedText, NlpClient, PairItem, PairedText } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveDictionary } from "./liveDictionary.js";
import { createLiveExtras } from "./liveExtras.js";
import { createLivePairs, englishTokens } from "./livePairs.js";
import { storyRef } from "./stories.js";
import type { ReadingView } from "./types.js";

const TEXT = "De kat slaapt. Morgen bel ik op.";

function tokenize(text = TEXT): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = 0;
  for (const m of text.matchAll(/\p{L}+|[.]/gu)) {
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
  return out;
}
const TOKENS = tokenize();

/** The language server: every sentence becomes "EN <n>", each word aligns to "w<start>". */
function fakeServer() {
  const asked = { pairs: 0, align: 0 };
  const client = {
    async pairs(items: PairItem[]): Promise<PairedText[]> {
      asked.pairs++;
      return items.map((it, k) => ({
        text: it.text,
        translation: `EN ${k}`,
        source: "mt",
        english: englishTokens(`EN ${k}`),
        words: [],
        pairs: [{ nl: [0], en: [0], confidence: 0.9 }],
      }));
    },
    async align(items: AlignItem[]): Promise<AlignedText[]> {
      asked.align++;
      return items.map((it, k) => ({
        text: it.text,
        translation: `EN ${k}`,
        words: it.spans.map(([start, end]) => ({ start, end, text: `w${start}`, confidence: 0.9 })),
      }));
    },
  } as unknown as NlpClient;
  return { asked, nlp: async () => client };
}

/** No text is a bundled story or a cached news item. */
const none = async () => null;

const down = async (): Promise<NlpClient> => {
  throw new Error("no language server");
};

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close().catch(() => undefined);
});

async function addText(repo: VuurtorenRepository, textId: string, content: string) {
  await repo.append({
    type: "TextImported",
    textId,
    title: "Kat",
    lang: "nl",
    source: { kind: "paste" },
    content,
  });
  await repo.saveTextAnalysis({
    textId,
    contentHash: contentHash(content),
    tokens: tokenize(content),
    analyzerVersion: "v1",
  });
}

async function repoWithText(): Promise<VuurtorenRepository> {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "pc" });
  open.push(repo);
  await addText(repo, "t1", TEXT);
  return repo;
}

/** The fake server, rejecting its English for every sentence of TEXT. */
function rejectingText() {
  const server = fakeServer();
  const theirs = new Set(["De kat slaapt.", "Morgen bel ik op."]);
  const nlp = async () => {
    const c = await server.nlp();
    return {
      ...c,
      align: c.align.bind(c),
      async pairs(items: PairItem[]) {
        return (await c.pairs(items)).map((r, k) =>
          theirs.has(items[k]!.text) ? { ...r, translation: "" } : r,
        );
      },
    } as unknown as NlpClient;
  };
  return { asked: server.asked, nlp };
}

describe("text extras", () => {
  it("are made once per text where there is a language server, with every word's English", async () => {
    const repo = await repoWithText();
    const server = fakeServer();
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: server.nlp });
    const extras = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary,
      pauseMs: 0,
    });
    extras.fillLater();
    await vi.waitFor(async () => expect((await repo.textExtras("t1"))?.sentences).toHaveLength(2));
    const x = (await repo.textExtras("t1"))!;
    expect(x.analyzerVersion).toBe("v1");
    expect(x.sentences[0]).toEqual({
      sent: 0,
      english: "EN 0",
      source: { kind: "offline", model: "opus-mt-nl-en" },
      pairs: [{ nl: [0], en: [0], confidence: 0.9 }],
      // "De" "kat" "slaapt": tokens 0-2, aligned by their place in the sentence.
      align: [
        [0, "w0", 0.9],
        [1, "w3", 0.9],
        [2, "w7", 0.9],
      ],
    });
    // Nothing more to make: the next run asks nothing.
    const before = { ...server.asked };
    extras.fillLater();
    await new Promise((r) => setTimeout(r, 20));
    expect(server.asked).toEqual(before);
  });

  it("are never made for a bundled story: it brings its own English and pairs", async () => {
    const repo = await repoWithText();
    await repo.append({
      type: "TextImported",
      textId: "s1",
      title: "De koe op de toren",
      lang: "nl",
      source: { kind: "paste", ref: storyRef("de-koe-op-de-toren") },
      content: TEXT,
    });
    await repo.saveTextAnalysis({
      textId: "s1",
      contentHash: contentHash(TEXT),
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    const server = fakeServer();
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: server.nlp });
    const extras = createLiveExtras({
      repo,
      bundledFor: async (ref) => (ref === storyRef("de-koe-op-de-toren") ? {} : null),
      nlp: server.nlp,
      dictionary,
      pauseMs: 0,
    });
    extras.fillLater();
    // The own text gets its extras; the story is passed over, and nothing is asked for it.
    await vi.waitFor(async () => expect(await repo.textExtras("t1")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(await repo.textExtras("s1")).toBeNull();
    expect(server.asked.pairs).toBe(1);
  });

  it("let a device without a language server read: the word sheet and side by side", async () => {
    const repo = await repoWithText();
    const server = fakeServer();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");

    // Now as the phone: no server at all.
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: down });
    const extras = createLiveExtras({ repo, bundledFor: none, nlp: down, dictionary });
    const text = (await repo.getText("t1"))!;
    const here = await extras.seed(text, TOKENS);
    // Each word's English in its sentence, for the reader's per-sentence meanings.
    const kat = TOKENS.find((t) => t.text === "kat")!;
    expect(here?.get(kat.i)).toBe("w3");
    expect(
      (await dictionary.translateSentences(["Morgen bel ik op."])).get("Morgen bel ik op."),
    ).toBe("EN 1");
    const word = { sentence: "De kat slaapt.", start: 3, end: 6 };
    expect((await dictionary.alignWords([word])).get(dictionary.alignKey(word))).toMatchObject({
      text: "w3",
      confident: true,
    });

    const view = { text, tokens: TOKENS, plans: [] } as unknown as ReadingView;
    const pairs = createLivePairs({
      view: async () => view,
      nlp: down,
      aiReady: () => false,
      aiTranslate: async () => [],
      textPairs: (v) => extras.pairs(v.text),
    });
    const got = await pairs.sentencePairs("t1", [0, 1]);
    expect(got.map((p) => [p.english, p.source, p.pairs[0]?.nl])).toEqual([
      ["EN 0", "offline", [0]],
      ["EN 1", "offline", [4]],
    ]);
  });

  it("give a separable verb the English of its joined pair, for the reader and the card alike", async () => {
    // "bel … op": op is the particle of bel.
    const tokens = TOKENS.map((t) => (t.text === "op" ? { ...t, particle_of: 5 } : t));
    const repo = await createRepository(await createNodeDriver(), { deviceId: "pc" });
    open.push(repo);
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Kat",
      lang: "nl",
      source: { kind: "paste" },
      content: TEXT,
    });
    await repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(TEXT),
      tokens,
      analyzerVersion: "v1",
    });
    const save = (pairs: { nl: number[]; en: number[]; confidence: number }[]) =>
      repo.saveTextExtras({
        textId: "t1",
        contentHash: contentHash(TEXT),
        analyzerVersion: "v1",
        madeAt: 1,
        mtModel: "opus-mt-nl-en",
        sentences: [
          {
            sent: 1,
            english: "Tomorrow I ring up.",
            pairs,
            align: [
              [5, "call", 0.9],
              [7, "up", 0.9],
            ],
          },
        ],
      });
    const text = (await repo.getText("t1"))!;
    const bel = { sentence: "Morgen bel ik op.", start: 7, end: 10 };
    const seeded = async () => {
      const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: down });
      const extras = createLiveExtras({ repo, bundledFor: none, nlp: down, dictionary });
      const here = await extras.seed(text, tokens);
      const aligned = (await dictionary.alignWords([bel])).get(dictionary.alignKey(bel));
      return { extras, here, aligned };
    };

    await save([{ nl: [1, 3], en: [2, 3], confidence: 0.9 }]);
    const joined = await seeded();
    expect(joined.here?.get(5)).toBe("ring up");
    expect(joined.aligned?.text).toBe("ring up");
    expect((await joined.extras.joinedAlign(text, tokens, 5))?.text).toBe("ring up");
    // Only the verb: the particle and other words go as before.
    expect(await joined.extras.joinedAlign(text, tokens, 7)).toBeUndefined();
    expect(await joined.extras.joinedAlign(text, tokens, 1)).toBeUndefined();

    // A pair of the verb alone: no meaning for the reader, the word sheet's English as before.
    await save([{ nl: [1], en: [2], confidence: 0.9 }]);
    const alone = await seeded();
    expect(alone.here?.has(5)).toBe(false);
    expect(alone.aligned?.text).toBe("call");
    expect(await alone.extras.joinedAlign(text, tokens, 5)).toBeUndefined();
  });

  it("format 2: a word the server had no English for is kept, so the phone doesn't ask again", async () => {
    const repo = await repoWithText();
    const server = fakeServer();
    // The server knows no English for "kat" (start 3).
    const blank = async () => {
      const c = await server.nlp();
      return {
        ...c,
        pairs: c.pairs.bind(c),
        async align(items: AlignItem[]) {
          return (await c.align(items)).map((r) => ({
            ...r,
            words: r.words.map((w) => (w.start === 3 ? { ...w, text: "", confidence: 0 } : w)),
          }));
        },
      } as unknown as NlpClient;
    };
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: blank,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences[0]?.align).toContainEqual([1, null, 0]);
    expect(x.mtModel).toBe("opus-mt-nl-en");

    // The phone: a server it must not ask.
    const nlp = vi.fn(down);
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp });
    await createLiveExtras({ repo, bundledFor: none, nlp, dictionary }).seed(
      (await repo.getText("t1"))!,
      TOKENS,
    );
    const kat = { sentence: "De kat slaapt.", start: 3, end: 6 };
    expect((await dictionary.alignWords([kat])).get(dictionary.alignKey(kat))).toBeUndefined();
    expect(nlp).not.toHaveBeenCalled();
  });

  it("format 2: meanings built from parts travel, for the phone's dictionary has none", async () => {
    const repo = await repoWithText();
    const server = fakeServer();
    const built = {
      pos: "NOUN",
      article: "de",
      glosses: ["cat nap"],
      origin: "compound" as const,
      formed: "kat + slaap",
    };
    const withGloss = async () => {
      const c = await server.nlp();
      return {
        pairs: c.pairs.bind(c),
        align: c.align.bind(c),
        // "kat" is in every dictionary; "slaapt" (as a lemma here) only built from its parts.
        async gloss(_lang: string, words: string[]) {
          return Object.fromEntries(
            words.map((w) => [
              w,
              w === "kat"
                ? [{ pos: "NOUN", article: "de", glosses: ["cat"] }]
                : w === "slaapt"
                  ? [built]
                  : [],
            ]),
          );
        },
      } as unknown as NlpClient;
    };
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: withGloss,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");
    expect((await repo.textExtras("t1"))?.glosses).toEqual({ slaapt: [built] });

    // The phone: no server; the bundle's built meaning answers.
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: down });
    await createLiveExtras({ repo, bundledFor: none, nlp: down, dictionary }).seed(
      (await repo.getText("t1"))!,
      TOKENS,
    );
    const got = await dictionary.lookupGlosses([{ key: "slaapt", lemma: "slaapt", pos: "NOUN" }]);
    expect(got.found.get("slaapt")).toBe("cat nap");
  });

  it("a rejected sentence is left out of the extras", async () => {
    const repo = await repoWithText();
    const server = fakeServer();
    // The server rejects its English for sentence 1.
    const rejecting = async () => {
      const c = await server.nlp();
      return {
        ...c,
        align: c.align.bind(c),
        async pairs(items: PairItem[]) {
          return (await c.pairs(items)).map((r, k) => (k === 1 ? { ...r, translation: "" } : r));
        },
      } as unknown as NlpClient;
    };
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: rejecting,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences.map((s) => s.sent)).toEqual([0]);
  });

  it("extras record the offline source", async () => {
    const repo = await repoWithText();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: fakeServer().nlp,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences).toHaveLength(2);
    for (const s of x.sentences)
      expect(s.source).toEqual({ kind: "offline", model: "opus-mt-nl-en" });
    expect(x.englishBy).toBe("offline");
  });

  it("side by side gets each stored sentence's source", async () => {
    const repo = await repoWithText();
    const x = {
      textId: "t1",
      contentHash: contentHash(TEXT),
      analyzerVersion: "v1",
      madeAt: 5,
      englishBy: "offline+ai" as const,
      sentences: [
        {
          sent: 0,
          english: "EN 0",
          source: { kind: "ai" as const, model: "m" },
          pairs: [],
          align: [],
        },
        // Made before 0.4.8: no source.
        { sent: 1, english: "EN 1", pairs: [], align: [] },
      ],
    };
    await repo.saveTextExtras(x);
    const extras = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: down,
      dictionary: { seedSentences: () => undefined },
    });
    const got = await extras.pairs((await repo.getText("t1"))!);
    expect(got.get(0)).toEqual({ english: "EN 0", pairs: [], source: "ai" });
    expect(got.get(1)).toEqual({ english: "EN 1", pairs: [] });
  });

  it("old extras with any English are not made again", async () => {
    // Re-making unopened texts waits for a change in the offline English (Gate 2 kept it).
    const repo = await repoWithText();
    await repo.saveTextExtras({
      textId: "t1",
      contentHash: contentHash(TEXT),
      analyzerVersion: "v1",
      madeAt: 5,
      sentences: [
        { sent: 0, english: "", pairs: [], align: [] },
        { sent: 1, english: "OLD", pairs: [], align: [] },
      ],
    });
    const server = fakeServer();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      pauseMs: 0,
    }).fillLater();
    expect(server.asked).toEqual({ pairs: 0, align: 0 });
    expect((await repo.textExtras("t1"))?.sentences[1]?.english).toBe("OLD");
  });

  it("a text whose every sentence is rejected saves nothing and is tried again next session", async () => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "pc" });
    open.push(repo);
    // t0 is older, so it comes after t1.
    await addText(repo, "t0", "Hallo daar.");
    await addText(repo, "t1", TEXT);
    const server = rejectingText();
    const session = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      pauseMs: 0,
    });
    await session.fillLater();
    expect(await repo.textExtras("t1")).toBeNull();
    // The text behind it is made all the same.
    expect((await repo.textExtras("t0"))?.sentences).toHaveLength(1);
    expect(server.asked.pairs).toBe(2);
    // Not asked again this session.
    await session.fillLater();
    expect(server.asked.pairs).toBe(2);
    // The next session tries again.
    const good = fakeServer();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: good.nlp,
      dictionary: { seedSentences: () => undefined },
      pauseMs: 0,
    }).fillLater();
    expect(good.asked.pairs).toBe(1);
    expect((await repo.textExtras("t1"))?.sentences.map((s) => s.english)).toEqual([
      "EN 0",
      "EN 1",
    ]);
  });

  it("old extras with no English in any sentence are made again, once a session", async () => {
    // Left by the 0.4.5 server bug that rejected every sentence.
    const repo = await repoWithText();
    const broken = [
      { sent: 0, english: "", pairs: [], align: [] },
      { sent: 1, english: "", pairs: [], align: [] },
    ];
    await repo.saveTextExtras({
      textId: "t1",
      contentHash: contentHash(TEXT),
      analyzerVersion: "v1",
      madeAt: 5,
      sentences: broken,
    });
    const deps = {
      repo,
      bundledFor: none,
      dictionary: { seedSentences: () => undefined },
      pauseMs: 0,
    };
    // Still rejected: the old row stays, and the text is not asked again this session.
    const still = rejectingText();
    const session = createLiveExtras({ ...deps, nlp: still.nlp });
    await session.fillLater();
    expect((await repo.textExtras("t1"))?.sentences).toEqual(broken);
    await session.fillLater();
    expect(still.asked.pairs).toBe(1);
    // The next session, with the server mended.
    await createLiveExtras({ ...deps, nlp: fakeServer().nlp }).fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline");
    expect(x.sentences.map((s) => s.english)).toEqual(["EN 0", "EN 1"]);
  });

  it("are not used for another analysis of the text", async () => {
    const repo = await repoWithText();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: fakeServer().nlp,
      dictionary: { seedSentences: () => undefined },
    }).make("t1");
    // Analysed again by a newer analyzer: the old extras index other tokens.
    await repo.saveTextAnalysis({
      textId: "t1",
      contentHash: contentHash(TEXT),
      tokens: TOKENS,
      analyzerVersion: "v2",
    });
    const extras = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: down,
      dictionary: { seedSentences: () => undefined },
    });
    expect((await extras.pairs((await repo.getText("t1"))!)).size).toBe(0);
  });
});

const THREE = "De kat slaapt. Morgen bel ik op. Hij komt.";

/**
 * The server for a re-make: a given English comes back as it was (forced decoding); without
 * one, sentence k becomes "EN k". `align.given` false: an older align that ignores it.
 */
function forcingServer(opts: { alignGiven?: boolean; pairsPending?: Promise<void> } = {}) {
  const asked = { pairs: [] as PairItem[][], align: [] as AlignItem[][] };
  const client = {
    async pairs(items: PairItem[]): Promise<PairedText[]> {
      asked.pairs.push(items);
      await opts.pairsPending;
      return items.map((it, k) => {
        const english = it.translation ?? `EN ${k}`;
        return {
          text: it.text,
          translation: english,
          source: it.translation ? "given" : "mt",
          english: englishTokens(english),
          words: [],
          pairs: [{ nl: [0], en: [0], confidence: 0.8 }],
        };
      });
    },
    async align(items: AlignItem[]): Promise<AlignedText[]> {
      asked.align.push(items);
      return items.map((it, k) => {
        const given = opts.alignGiven !== false && it.translation;
        return {
          text: it.text,
          translation: given ? it.translation! : `MT ${k}`,
          ...(given ? { source: "given" as const } : {}),
          words: it.spans.map(([start, end]) => ({
            start,
            end,
            text: `w${start}`,
            confidence: 0.9,
          })),
        };
      });
    },
  } as unknown as NlpClient;
  return { asked, nlp: async () => client };
}

/** THREE's extras by analyzer v1: each sentence's English "OLD <n>", its words aligned. */
async function staleText(): Promise<VuurtorenRepository> {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "pc" });
  open.push(repo);
  await addText(repo, "t1", THREE);
  const tokens = tokenize(THREE);
  await repo.saveTextExtras({
    textId: "t1",
    contentHash: contentHash(THREE),
    analyzerVersion: "v1",
    madeAt: 5,
    mtModel: "opus-mt-nl-en",
    englishBy: "offline",
    sentences: [0, 1, 2].map((sent) => ({
      sent,
      english: `OLD ${sent}`,
      source: { kind: "offline" as const, model: "opus-mt-nl-en" },
      pairs: [],
      align: tokens
        .filter((t) => t.sent === sent && t.is_word)
        .map((t): [number, string, number] => [t.i, `old${t.i}`, 0.9]),
    })),
  });
  return repo;
}

/** THREE analysed again by v2, which reads sentences 1 and 2 as one ("op. Hij"). */
async function reanalyse(repo: VuurtorenRepository, merge = true): Promise<void> {
  const tokens = tokenize(THREE).map((t) => (merge && t.sent === 2 ? { ...t, sent: 1 } : t));
  await repo.saveTextAnalysis({
    textId: "t1",
    contentHash: contentHash(THREE),
    tokens,
    analyzerVersion: "v2",
  });
}

describe("stale extras (a newer analyzer)", () => {
  it("a stale opened text keeps its English for unchanged sentences, new English for changed ones", async () => {
    const repo = await staleText();
    await reanalyse(repo);
    const server = forcingServer();
    const session = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      opened: () => true,
      pauseMs: 0,
    });
    await session.fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.analyzerVersion).toBe("v2");
    expect(x.sentences.map((s) => [s.sent, s.english])).toEqual([
      [0, "OLD 0"],
      [1, "EN 1"],
    ]);
    expect(x.sentences[0]!.source).toEqual({ kind: "offline", model: "opus-mt-nl-en" });
    // Pairs and word meanings of the kept sentence are read off its English.
    expect(server.asked.pairs[0]!.map((it) => it.translation)).toEqual(["OLD 0", undefined]);
    expect(server.asked.align[0]![0]!.translation).toBe("OLD 0");
    expect(x.sentences[0]!.pairs).toEqual([{ nl: [0], en: [0], confidence: 0.8 }]);
    expect(x.sentences[0]!.align[0]).toEqual([0, "w0", 0.9]);
    // Once: the next run asks nothing.
    await session.fillLater();
    expect(server.asked.pairs).toHaveLength(1);
  });

  it("an up-to-date text is not touched", async () => {
    const repo = await staleText();
    const server = forcingServer();
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      opened: () => true,
      pauseMs: 0,
    }).fillLater();
    expect(server.asked.pairs).toHaveLength(0);
    expect((await repo.textExtras("t1"))!.madeAt).toBe(5);
  });

  it("an older align that ignores the given English keeps the English, without its words", async () => {
    const repo = await staleText();
    await reanalyse(repo, false);
    await createLiveExtras({
      repo,
      bundledFor: none,
      nlp: forcingServer({ alignGiven: false }).nlp,
      dictionary: { seedSentences: () => undefined },
      pauseMs: 0,
    }).fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.analyzerVersion).toBe("v2");
    expect(x.sentences.map((s) => s.english)).toEqual(["OLD 0", "OLD 1", "OLD 2"]);
    expect(x.sentences.every((s) => s.align.length === 0)).toBe(true);
  });

  it("opened while being made: nothing is saved when English would change", async () => {
    const repo = await staleText();
    await reanalyse(repo);
    let opened = false;
    let release!: () => void;
    const pending = new Promise<void>((r) => (release = r));
    const server = forcingServer({ pairsPending: pending });
    const run = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      opened: () => opened,
      pauseMs: 0,
    }).fillLater();
    await vi.waitFor(() => expect(server.asked.pairs).toHaveLength(1));
    opened = true;
    release();
    await run;
    const x = (await repo.textExtras("t1"))!;
    expect(x.analyzerVersion).toBe("v1");
    expect(x.sentences.map((s) => s.english)).toEqual(["OLD 0", "OLD 1", "OLD 2"]);
  });

  it("opened while being made: saved when every sentence keeps its English", async () => {
    const repo = await staleText();
    await reanalyse(repo, false);
    let opened = false;
    let release!: () => void;
    const pending = new Promise<void>((r) => (release = r));
    const server = forcingServer({ pairsPending: pending });
    const run = createLiveExtras({
      repo,
      bundledFor: none,
      nlp: server.nlp,
      dictionary: { seedSentences: () => undefined },
      opened: () => opened,
      pauseMs: 0,
    }).fillLater();
    await vi.waitFor(() => expect(server.asked.pairs).toHaveLength(1));
    opened = true;
    release();
    await run;
    const x = (await repo.textExtras("t1"))!;
    expect(x.analyzerVersion).toBe("v2");
    expect(x.sentences.map((s) => s.english)).toEqual(["OLD 0", "OLD 1", "OLD 2"]);
  });
});

/** The AI provider: sentence k of a call becomes "AI <text>"; `answer` overrides it. */
function fakeAI(
  opts: {
    answer?: (sentences: string[]) => Promise<string[]>;
    ready?: boolean;
  } = {},
) {
  const asked: string[][] = [];
  return {
    asked,
    ai: {
      ready: () => opts.ready !== false,
      model: () => "claude-test",
      async translate(sentences: string[]) {
        asked.push(sentences);
        return opts.answer ? opts.answer(sentences) : sentences.map((s) => `AI ${s}`);
      },
    },
  };
}

/** TEXT with no extras yet, on a fresh repository. */
async function freshText(): Promise<VuurtorenRepository> {
  return repoWithText();
}

/** TEXT's extras as saved by `englishBy`: "offline" (OLD n) or "offline+ai" (AI-n). */
async function savedText(englishBy: "offline" | "offline+ai"): Promise<VuurtorenRepository> {
  const repo = await repoWithText();
  await repo.saveTextExtras({
    textId: "t1",
    contentHash: contentHash(TEXT),
    analyzerVersion: "v1",
    madeAt: 5,
    mtModel: "opus-mt-nl-en",
    englishBy,
    sentences: [0, 1].map((sent) => ({
      sent,
      english: englishBy === "offline" ? `OLD ${sent}` : `AI-${sent}`,
      source:
        englishBy === "offline"
          ? { kind: "offline" as const, model: "opus-mt-nl-en" }
          : { kind: "ai" as const, model: "claude-test" },
      pairs: [],
      align: TOKENS.filter((t) => t.sent === sent && t.is_word).map(
        (t): [number, string, number] => [t.i, `old${t.i}`, 0.9],
      ),
    })),
  });
  return repo;
}

describe("English from AI", () => {
  const base = { bundledFor: none, dictionary: { seedSentences: () => undefined }, pauseMs: 0 };

  it("offline source never calls the AI", async () => {
    const repo = await freshText();
    const ai = fakeAI();
    await createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "offline",
    }).fillLater();
    expect(ai.asked).toHaveLength(0);
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline");
    expect(x.sentences.map((s) => s.english)).toEqual(["EN 0", "EN 1"]);
  });

  it("every sentence goes to the AI once and is stored with source ai", async () => {
    const repo = await freshText();
    const ai = fakeAI();
    const server = forcingServer();
    const session = createLiveExtras({
      ...base,
      repo,
      nlp: server.nlp,
      ai: ai.ai,
      source: async () => "ai",
    });
    await session.fillLater();
    expect(ai.asked).toEqual([["De kat slaapt.", "Morgen bel ik op."]]);
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline+ai");
    expect(x.sentences.map((s) => [s.english, s.source])).toEqual([
      ["AI De kat slaapt.", { kind: "ai", model: "claude-test" }],
      ["AI Morgen bel ik op.", { kind: "ai", model: "claude-test" }],
    ]);
    // Once: the next run asks nothing.
    await session.fillLater();
    expect(ai.asked).toHaveLength(1);
  });

  it("word meanings and pairs are read off the AI English", async () => {
    const repo = await freshText();
    const server = forcingServer();
    await createLiveExtras({
      ...base,
      repo,
      nlp: server.nlp,
      ai: fakeAI().ai,
      source: async () => "ai",
    }).fillLater();
    // The offline pass first, then the AI English given to pairs and align (forced decoding).
    expect(server.asked.pairs.at(-1)!.map((it) => it.translation)).toEqual([
      "AI De kat slaapt.",
      "AI Morgen bel ik op.",
    ]);
    expect(server.asked.align.at(-1)!.map((it) => it.translation)).toEqual([
      "AI De kat slaapt.",
      "AI Morgen bel ik op.",
    ]);
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences[0]!.pairs).toEqual([{ nl: [0], en: [0], confidence: 0.8 }]);
    expect(x.sentences[0]!.align[0]).toEqual([0, "w0", 0.9]);
  });

  it("an older server keeps the AI English and leaves its words empty", async () => {
    const repo = await freshText();
    await createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer({ alignGiven: false }).nlp,
      ai: fakeAI().ai,
      source: async () => "ai",
    }).fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences.map((s) => s.english)).toEqual([
      "AI De kat slaapt.",
      "AI Morgen bel ik op.",
    ]);
    expect(x.sentences.every((s) => s.align.length === 0)).toBe(true);
  });

  it("a sentence the AI leaves out keeps its offline English", async () => {
    const repo = await freshText();
    const ai = fakeAI({ answer: async () => ["", "B."] });
    await createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
    }).fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.sentences.map((s) => [s.english, s.source?.kind])).toEqual([
      ["EN 0", "offline"],
      ["B.", "ai"],
    ]);
    expect(x.englishBy).toBe("offline+ai");
  });

  it("a provider failure saves the offline English and rests", async () => {
    const repo = await freshText();
    const ai = fakeAI({
      answer: async () => {
        throw new Error("429");
      },
    });
    const session = createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
    });
    await session.fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline");
    expect(x.sentences.map((s) => s.english)).toEqual(["EN 0", "EN 1"]);
    // Resting: a new text is made offline, and the AI is not asked again.
    await addText(repo, "t2", "Hij komt.");
    await session.fillLater();
    expect((await repo.textExtras("t2"))?.englishBy).toBe("offline");
    expect(ai.asked).toHaveLength(1);
  });

  it("an opened text gets no AI English", async () => {
    const repo = await freshText();
    const ai = fakeAI();
    await createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
      opened: () => true,
    }).fillLater();
    expect(ai.asked).toHaveLength(0);
    expect((await repo.textExtras("t1"))?.englishBy).toBe("offline");
  });

  it("a text opened while the AI answers is saved with the offline English", async () => {
    const repo = await freshText();
    let opened = false;
    let release!: () => void;
    const pending = new Promise<void>((r) => (release = r));
    const ai = fakeAI({
      answer: async (s) => {
        await pending;
        return s.map((t) => `AI ${t}`);
      },
    });
    const run = createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
      opened: () => opened,
    }).fillLater();
    await vi.waitFor(() => expect(ai.asked).toHaveLength(1));
    opened = true;
    release();
    await run;
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline");
    expect(x.sentences.map((s) => s.english)).toEqual(["EN 0", "EN 1"]);
  });

  it("no language server: nothing goes to the AI", async () => {
    const repo = await freshText();
    const ai = fakeAI();
    await createLiveExtras({
      ...base,
      repo,
      nlp: down,
      ai: ai.ai,
      source: async () => "ai",
    }).fillLater();
    expect(ai.asked).toHaveLength(0);
  });

  it("AI not ready: nothing goes to the AI", async () => {
    const repo = await freshText();
    const ai = fakeAI({ ready: false });
    await createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
    }).fillLater();
    expect(ai.asked).toHaveLength(0);
    expect((await repo.textExtras("t1"))?.englishBy).toBe("offline");
  });

  it("switching to AI re-makes an unopened text once", async () => {
    const repo = await savedText("offline");
    const ai = fakeAI();
    const session = createLiveExtras({
      ...base,
      repo,
      nlp: forcingServer().nlp,
      ai: ai.ai,
      source: async () => "ai",
    });
    await session.fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline+ai");
    expect(x.sentences.map((s) => s.english)).toEqual([
      "AI De kat slaapt.",
      "AI Morgen bel ik op.",
    ]);
    await session.fillLater();
    expect(ai.asked).toHaveLength(1);
  });

  it("switching to AI leaves an opened text as it is", async () => {
    const repo = await savedText("offline");
    const ai = fakeAI();
    const server = forcingServer();
    await createLiveExtras({
      ...base,
      repo,
      nlp: server.nlp,
      ai: ai.ai,
      source: async () => "ai",
      opened: () => true,
    }).fillLater();
    expect(ai.asked).toHaveLength(0);
    expect(server.asked.pairs).toHaveLength(0);
    expect((await repo.textExtras("t1"))!.madeAt).toBe(5);
  });

  it("the stored AI English is what side by side, Translate and the word card show", async () => {
    const repo = await savedText("offline+ai");
    const dictionary = createLiveDictionary({ repo, lang: async () => "nl", nlp: down });
    const ai = fakeAI();
    const extras = createLiveExtras({ ...base, repo, nlp: down, dictionary, ai: ai.ai });
    const text = (await repo.getText("t1"))!;
    await extras.seed(text, TOKENS);
    expect(
      (await dictionary.translateSentences(["Morgen bel ik op."])).get("Morgen bel ik op."),
    ).toBe("AI-1");
    const word = { sentence: "De kat slaapt.", start: 3, end: 6 };
    expect((await dictionary.alignWords([word])).get(dictionary.alignKey(word))?.text).toBe("old1");
    const view = { text, tokens: TOKENS, plans: [] } as unknown as ReadingView;
    const pairs = createLivePairs({
      view: async () => view,
      nlp: down,
      aiReady: () => true,
      aiTranslate: (s) => ai.ai.translate(s),
      textPairs: (v) => extras.pairs(v.text),
    });
    const got = await pairs.sentencePairs("t1", [0, 1]);
    expect(got.map((p) => [p.english, p.source])).toEqual([
      ["AI-0", "ai"],
      ["AI-1", "ai"],
    ]);
    expect(ai.asked).toHaveLength(0);
  });

  it("switching back to offline re-makes an unopened AI text once", async () => {
    const repo = await savedText("offline+ai");
    const ai = fakeAI();
    const server = forcingServer();
    const session = createLiveExtras({
      ...base,
      repo,
      nlp: server.nlp,
      ai: ai.ai,
      source: async () => "offline",
    });
    await session.fillLater();
    const x = (await repo.textExtras("t1"))!;
    expect(x.englishBy).toBe("offline");
    expect(x.sentences.map((s) => [s.english, s.source?.kind])).toEqual([
      ["EN 0", "offline"],
      ["EN 1", "offline"],
    ]);
    // The AI English is not given back to the server.
    expect(server.asked.pairs[0]!.map((it) => it.translation)).toEqual([undefined, undefined]);
    await session.fillLater();
    expect(server.asked.pairs).toHaveLength(1);
    expect(ai.asked).toHaveLength(0);
  });
});
