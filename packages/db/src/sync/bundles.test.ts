/** Text bundles: a text analysed on one device reads on another that has no language server. */
import type { AnalyzedToken } from "@app/core";
import { describe, expect, it } from "vitest";
import { contentHash } from "../hash.js";
import { createNodeDriver } from "../node.js";
import { createRepository } from "../repository.js";
import { LIGHT_ARGON2, memoryStore } from "../testing.js";
import { openVault, syncOnce } from "./engine.js";
import type { SyncStore } from "./store.js";

const T0 = Date.UTC(2026, 10, 22, 12);
const PASS = "lange zinnen lezen";
const CONTENT = "De kat slaapt. Hij droomt.";
const HASH = contentHash(CONTENT);

async function device(id: string, start: number) {
  let t = start;
  return createRepository(await createNodeDriver(), { deviceId: id, now: () => t++ });
}

const tok = (i: number, lemma: string, sent: number): AnalyzedToken =>
  ({ i, text: lemma, lemma, is_word: true, sent }) as unknown as AnalyzedToken;
const TOKENS = [tok(0, "de", 0), tok(1, "kat", 0), tok(2, "slapen", 0), tok(3, "hij", 1)];
const HITS = [{ topic: "inversion", tokens: [0], sent: 0, start: 0, end: 2, note: "" }];
const SENTENCES = [
  {
    sent: 0,
    english: "The cat is sleeping.",
    pairs: [{ nl: [1], en: [1], confidence: 0.9 }],
    align: [[1, "cat", 0.9]] as [number, string, number][],
  },
];

async function twoDevices() {
  const store = memoryStore();
  const a = await device("aaaaaaaaaaaa", T0);
  const b = await device("bbbbbbbbbbbb", T0 + 1000);
  const keyA = (await openVault(store, PASS, true, LIGHT_ARGON2)).key;
  const keyB = (await openVault(store, PASS, false)).key;
  await a.append({
    type: "TextImported",
    textId: "t1",
    title: "Kat",
    lang: "nl",
    source: { kind: "paste" },
    content: CONTENT,
  });
  return { store, a, b, keyA, keyB };
}

describe("text bundles", () => {
  it("carry the analysis, grammar and extras to a device that has none, sealed", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 3, hits: HITS });
    expect(
      await a.saveTextExtras({
        textId: "t1",
        contentHash: HASH,
        analyzerVersion: "v1",
        madeAt: T0 + 5,
        sentences: SENTENCES,
      }),
    ).toBe(true);
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });

    // Nothing readable in the place, and the name does not reveal the text.
    const bundles = [...store.files.keys()].filter((p) => p.includes("/analyses/"));
    expect(bundles).toHaveLength(1);
    expect(bundles[0]).toMatch(/^vuurtoren\/devices\/aaaaaaaaaaaa\/analyses\/[0-9a-f]+\.kan$/);
    expect(new TextDecoder().decode(store.files.get(bundles[0]!)!)).not.toContain("slapen");

    expect(await b.unanalysedTexts()).toEqual([]);
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    const text = await b.getText("t1");
    expect(text?.tokens?.map((t) => t.lemma)).toEqual(["de", "kat", "slapen", "hij"]);
    expect(text?.analyzerVersion).toBe("v1");
    expect((await b.textGrammar("t1"))?.hits).toEqual(HITS);
    expect((await b.textExtras("t1"))?.sentences).toEqual(SENTENCES);

    // B does not send A's bundle back; A sends nothing new.
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect([...store.files.keys()].filter((p) => p.includes("/analyses/"))).toHaveLength(1);
  });

  it("a bundle download the place refuses (its token was revoked) stops the sync", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    const revoked: SyncStore = {
      ...store,
      get: async (path) => {
        if (path.includes("/analyses/")) {
          throw Object.assign(new Error("The server logged this device out."), { refused: true });
        }
        return store.get(path);
      },
    };
    await expect(syncOnce(b, revoked, keyB, { deviceName: "Phone" })).rejects.toThrow(
      "The server logged this device out.",
    );
  });

  it("sends a bundle again when its extras come later, and the other device picks them up", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect(await b.unanalysedTexts()).toEqual([{ textId: "t1", contentHash: HASH }]);

    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect(await b.textExtras("t1")).toBeNull();
    expect(await b.unanalysedTexts()).toEqual([]);

    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 50_000,
      sentences: SENTENCES,
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    expect([...store.files.keys()].filter((p) => p.includes("/analyses/"))).toHaveLength(1);
    // B has the analysis without extras: it looks for them, and gets them.
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    expect((await b.textExtras("t1"))?.sentences).toEqual(SENTENCES);
  });

  it("asks again for a text whose grammar is older than the app's, and takes the newer hits", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 1, hits: HITS });
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences: SENTENCES,
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone", grammarVersion: 1 });
    expect((await b.textGrammar("t1"))?.version).toBe(1);

    // The computer updates and detects the text again; the phone (no language server) has v1.
    const newer = [{ ...HITS[0]!, topic: "personal-pronouns" }];
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 2, hits: newer });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone", grammarVersion: 2 });
    const got = await b.textGrammar("t1");
    expect(got?.version).toBe(2);
    expect(got?.hits).toEqual(newer);
  });

  it("a device that took the offline extras takes the AI English made after, while the text is unopened there", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 3, hits: HITS });
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences: SENTENCES,
      englishBy: "offline",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    const asked: string[] = [];
    let unopened = true;
    const newerBundle = async (id: string) => {
      asked.push(id);
      return unopened;
    };
    const at = T0 + 60_000;
    await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => at, newerBundle });
    expect((await b.textExtras("t1"))?.englishBy).toBe("offline");

    // The AI pass on A ends after that sync: its bundle goes again, under the same name.
    const aiSentences = [
      { ...SENTENCES[0]!, english: "The cat sleeps.", source: { kind: "ai" as const, model: "m" } },
    ];
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 30_000,
      sentences: aiSentences,
      englishBy: "offline+ai",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    expect([...store.files.keys()].filter((p) => p.includes("/analyses/"))).toHaveLength(1);

    // Not asked again right away.
    await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => at + 60_000, newerBundle });
    expect((await b.textExtras("t1"))?.englishBy).toBe("offline");

    // Opened on B: B keeps the English it showed.
    unopened = false;
    await syncOnce(b, store, keyB, {
      deviceName: "Phone",
      now: () => at + 16 * 60_000,
      newerBundle,
    });
    expect((await b.textExtras("t1"))?.englishBy).toBe("offline");

    unopened = true;
    await syncOnce(b, store, keyB, {
      deviceName: "Phone",
      now: () => at + 32 * 60_000,
      newerBundle,
    });
    const got = await b.textExtras("t1");
    expect(got?.englishBy).toBe("offline+ai");
    expect(got?.sentences).toEqual(aiSentences);
    expect(asked).toContain("t1");
    // B does not send A's bundle back.
    await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => at + 33 * 60_000 });
    expect([...store.files.keys()].filter((p) => p.includes("/analyses/"))).toHaveLength(1);
  });

  it("a device without the newer-bundle check takes another device's bundle only once (0.4.7)", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 3, hits: HITS });
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences: SENTENCES,
      englishBy: "offline",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => T0 + 60_000 });
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 30_000,
      sentences: SENTENCES,
      englishBy: "offline+ai",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    const s = await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => T0 + 3_600_000 });
    expect(s.problems ?? []).toEqual([]);
    expect((await b.textExtras("t1"))?.englishBy).toBe("offline");
  });

  describe("a text whose grammar is older than the app's, and English from AI made after", () => {
    // The phone took the laptop's v1 bundle with offline English; the laptop then detects the
    // text again (v2) and adds English from AI. The phone syncs as the live app does, with both
    // the grammar version and the newer-bundle check.
    async function mixed(unopened: boolean, analyzer = "v1", ai = true) {
      const { store, a, b, keyA, keyB } = await twoDevices();
      await a.saveTextAnalysis({
        textId: "t1",
        contentHash: HASH,
        tokens: TOKENS,
        analyzerVersion: "v1",
      });
      await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 1, hits: HITS });
      await a.saveTextExtras({
        textId: "t1",
        contentHash: HASH,
        analyzerVersion: "v1",
        madeAt: T0 + 5,
        sentences: SENTENCES,
        englishBy: "offline",
      });
      await syncOnce(a, store, keyA, { deviceName: "Laptop" });
      await syncOnce(b, store, keyB, { deviceName: "Phone", grammarVersion: 1 });
      expect((await b.textExtras("t1"))?.englishBy).toBe("offline");

      // An updated language server may also analyse the text again (a new analyzer version).
      if (analyzer !== "v1") {
        await a.saveTextAnalysis({
          textId: "t1",
          contentHash: HASH,
          tokens: TOKENS,
          analyzerVersion: analyzer,
        });
      }
      const newer = [{ ...HITS[0]!, topic: "personal-pronouns" }];
      await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 2, hits: newer });
      const aiSentences = [
        {
          ...SENTENCES[0]!,
          english: "The cat sleeps.",
          source: { kind: "ai" as const, model: "m" },
        },
      ];
      await a.saveTextExtras({
        textId: "t1",
        contentHash: HASH,
        analyzerVersion: analyzer,
        madeAt: T0 + 30_000,
        sentences: ai ? aiSentences : SENTENCES,
        englishBy: ai ? "offline+ai" : "offline",
      });
      await syncOnce(a, store, keyA, { deviceName: "Laptop" });

      let gets = 0;
      const counting: SyncStore = {
        ...store,
        get: (path) => {
          if (path.includes("/analyses/")) gets++;
          return store.get(path);
        },
      };
      const asked: string[] = [];
      const newerBundle = async (id: string) => {
        asked.push(id);
        return unopened;
      };
      await syncOnce(b, counting, keyB, {
        deviceName: "Phone",
        grammarVersion: 2,
        newerBundle,
        now: () => T0 + 3_600_000,
      });
      const getsNow = () => gets;
      return { store, counting, b, keyB, newer, aiSentences, gets, getsNow, asked };
    }

    it("an opened text takes the newer grammar and keeps the English it showed", async () => {
      const { store, b, keyB, newer, gets, asked } = await mixed(false);
      const grammar = await b.textGrammar("t1");
      expect(grammar?.version).toBe(2);
      expect(grammar?.hits).toEqual(newer);
      const extras = await b.textExtras("t1");
      expect(extras?.englishBy).toBe("offline");
      expect(extras?.sentences).toEqual(SENTENCES);
      // One download for the text, through one path, and the open-text rule was asked.
      expect(gets).toBe(1);
      expect(asked).toEqual(["t1"]);
      // The phone does not send the laptop's grammar back with its own English.
      await syncOnce(b, store, keyB, { deviceName: "Phone", now: () => T0 + 3_700_000 });
      expect([...store.files.keys()].filter((p) => p.includes("/analyses/"))).toHaveLength(1);
    });

    it("an unopened text takes the newer grammar and the English from AI", async () => {
      const { b, newer, aiSentences, gets } = await mixed(true);
      expect((await b.textGrammar("t1"))?.hits).toEqual(newer);
      const extras = await b.textExtras("t1");
      expect(extras?.englishBy).toBe("offline+ai");
      expect(extras?.sentences).toEqual(aiSentences);
      expect(gets).toBe(1);
    });

    describe("and the laptop analysed the text again (another analyzer version)", () => {
      // Its tokens would leave the phone's English on the old analysis, which then stops showing.
      async function keepsItsOwn(unopened: boolean, ai: boolean) {
        const { b, keyB, counting, getsNow } = await mixed(unopened, "v2", ai);
        const state = (await b.analysisStates()).find((s) => s.textId === "t1");
        expect(state?.analyzerVersion).toBe("v1");
        expect(state?.grammar).toBe(1);
        const extras = await b.textExtras("t1");
        expect(extras?.analyzerVersion).toBe("v1");
        expect(extras?.englishBy).toBe("offline");
        expect(extras?.sentences).toEqual(SENTENCES);
        // Not downloaded again within the day.
        await syncOnce(b, counting, keyB, {
          deviceName: "Phone",
          grammarVersion: 2,
          newerBundle: async () => unopened,
          now: () => T0 + 3 * 3_600_000,
        });
        expect(getsNow()).toBe(1);
      }

      it("an opened text keeps its analysis, grammar and English", async () => {
        await keepsItsOwn(false, true);
      });

      it("a text past the newer-bundle day keeps its analysis, grammar and English", async () => {
        // takesNewerBundle says no for a text added more than a day ago, opened or not.
        await keepsItsOwn(false, false);
      });

      it("an unopened text in its first day takes the whole newer bundle", async () => {
        const { b, newer, aiSentences } = await mixed(true, "v2");
        const state = (await b.analysisStates()).find((s) => s.textId === "t1");
        expect(state?.analyzerVersion).toBe("v2");
        expect((await b.textGrammar("t1"))?.hits).toEqual(newer);
        const extras = await b.textExtras("t1");
        expect(extras?.analyzerVersion).toBe("v2");
        expect(extras?.sentences).toEqual(aiSentences);
      });
    });
  });

  it("a bundle that brings no newer grammar is not downloaded again every round", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 1, hits: HITS });
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences: SENTENCES,
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone", grammarVersion: 1 });

    // The phone updates (grammar 2); the laptop and its server stay on grammar 1.
    let gets = 0;
    const counting: SyncStore = {
      ...store,
      get: (path) => {
        if (path.includes("/analyses/")) gets++;
        return store.get(path);
      },
    };
    const at = T0 + 3_600_000;
    const round = (t: number) =>
      syncOnce(b, counting, keyB, { deviceName: "Phone", grammarVersion: 2, now: () => t });
    await round(at);
    expect(gets).toBe(1);
    // The same v1 bundle again: not every 15 minutes.
    await round(at + 16 * 60_000);
    await round(at + 32 * 60_000);
    expect(gets).toBe(1);

    // The laptop updates later: the phone still gets the newer hits, within a day.
    const newer = [{ ...HITS[0]!, topic: "personal-pronouns" }];
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 2, hits: newer });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await round(at + 25 * 3_600_000);
    expect((await b.textGrammar("t1"))?.version).toBe(2);
  });

  it("waits a little for grammar and extras before sending a bundle without them", async () => {
    const { store, a, keyA } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    const analysed = (await a.analysisStates())[0]!.analyzedAt;
    const bundles = () => [...store.files.keys()].filter((p) => p.includes("/analyses/"));
    await syncOnce(a, store, keyA, { deviceName: "Laptop", now: () => analysed + 30_000 });
    expect(bundles()).toHaveLength(0);
    // Not made in time: it goes as it is (the phone can't read the text without it).
    await syncOnce(a, store, keyA, { deviceName: "Laptop", now: () => analysed + 3 * 60_000 });
    expect(bundles()).toHaveLength(1);
  });

  it("format 2: an empty alignment and the translation model travel too", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 3, hits: HITS });
    const sentences = [
      {
        ...SENTENCES[0]!,
        align: [
          [1, "cat", 0.9],
          [2, null, 0],
        ] as [number, string | null, number][],
      },
    ];
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences,
      mtModel: "opus-mt-nl-en",
    });
    expect((await a.textExtras("t1"))?.mtModel).toBe("opus-mt-nl-en");
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    const got = await b.textExtras("t1");
    expect(got?.sentences[0]?.align).toEqual([
      [1, "cat", 0.9],
      [2, null, 0],
    ]);
    expect(got?.mtModel).toBe("opus-mt-nl-en");
  });

  it("extras source and englishBy survive save, read and a bundle", async () => {
    const { store, a, b, keyA, keyB } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await a.saveTextGrammar({ textId: "t1", contentHash: HASH, version: 3, hits: HITS });
    const source = { kind: "offline" as const, model: "opus-mt-nl-en" };
    await a.saveTextExtras({
      textId: "t1",
      contentHash: HASH,
      analyzerVersion: "v1",
      madeAt: T0 + 5,
      sentences: [{ ...SENTENCES[0]!, source }],
      englishBy: "offline",
    });
    const mine = await a.textExtras("t1");
    expect(mine?.englishBy).toBe("offline");
    expect(mine?.sentences[0]?.source).toEqual(source);
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    await syncOnce(b, store, keyB, { deviceName: "Phone" });
    const got = await b.textExtras("t1");
    expect(got?.englishBy).toBe("offline");
    expect(got?.sentences[0]?.source).toEqual(source);
  });

  it("keeps extras only for the analysis they index", async () => {
    const { a } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v2",
    });
    expect(
      await a.saveTextExtras({
        textId: "t1",
        contentHash: HASH,
        analyzerVersion: "v1",
        madeAt: T0,
        sentences: SENTENCES,
      }),
    ).toBe(false);
    expect(
      await a.saveTextExtras({
        textId: "t1",
        contentHash: "other",
        analyzerVersion: "v2",
        madeAt: T0,
        sentences: SENTENCES,
      }),
    ).toBe(false);
  });

  it("a deleted text's bundle leaves the place", async () => {
    const { store, a, keyA } = await twoDevices();
    await a.saveTextAnalysis({
      textId: "t1",
      contentHash: HASH,
      tokens: TOKENS,
      analyzerVersion: "v1",
    });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    const bundles = () => [...store.files.keys()].filter((p) => p.includes("/analyses/"));
    expect(bundles()).toHaveLength(1);
    await a.append({ type: "TextDeleted", textId: "t1" });
    await syncOnce(a, store, keyA, { deviceName: "Laptop" });
    expect(bundles()).toEqual([]);
  });
});
