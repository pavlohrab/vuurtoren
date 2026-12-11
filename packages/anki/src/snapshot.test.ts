import { describe, expect, it } from "vitest";
import { AnkiConnectClient } from "./client.js";
import type { DetectFn } from "./detect.js";
import { fakeAnki, type FakeNote } from "./fake-anki.test-util.js";
import { buildSnapshot } from "./snapshot.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 17);
const NL = new Set([
  "de fiets",
  "fiets",
  "lopen",
  "het huis",
  "zij, ze",
  "gezellig",
  "De fiets is rood.",
  "Wij lopen.",
  "Het huis is groot.",
]);
const detect: DetectFn = async (texts) =>
  texts.map((t) => ({ lang: NL.has(t) ? "nl" : /[a-z]/i.test(t) ? "en" : null, confidence: 0.9 }));
// mimics /analyze/terms: strip article, split alternatives
const analyzeTerms = async (terms: string[]) =>
  terms.map((t) => {
    const [head = "", ...alts] = t.split(/\s*,\s*/);
    const m = /^(de|het) (.+)$/.exec(head);
    return { key: (m ? m[2]! : head).toLowerCase(), aliases: alts, article: m ? m[1]! : null };
  });

const notes: FakeNote[] = [
  {
    id: 1,
    deck: "NL",
    model: "Woord",
    fields: {
      Woord: "de fiets",
      Betekenis: "bike",
      Zin: "De <b>fiets</b> is rood.<br>Tweede regel.",
      ZinEN: "The bike is red.<br>Second.",
    },
    cards: [30, 5],
    lastReview: NOW - 10 * DAY,
  },
  {
    id: 2,
    deck: "NL",
    model: "Woord",
    fields: {
      Woord: "lopen",
      Betekenis: "to walk",
      Zin: "Wij lopen. Echt waar.",
      ZinEN: "We walk. Really.",
    },
    cards: [3],
    lastReview: NOW - 3 * DAY,
  },
  {
    id: 3,
    deck: "NL",
    model: "Woord",
    fields: {
      Woord: "het huis",
      Betekenis: "house",
      Zin: "Het huis is groot.",
      ZinEN: "The house is big.",
    },
    cards: [0],
  },
  {
    id: 4,
    deck: "Freq",
    model: "Freq",
    fields: { Word: "fiets", Definition: "bicycle", Rank: "12" },
    cards: [2],
    lastReview: NOW - 1 * DAY,
  },
  {
    id: 5,
    deck: "Freq",
    model: "Freq",
    fields: { Word: "zij, ze", Definition: "she", Rank: "13" },
    cards: [0],
  },
  {
    id: 6,
    deck: "Freq",
    model: "Freq",
    fields: { Word: "gezellig", Definition: "cozy", Rank: "14" },
    cards: [0],
  },
  ...Array.from({ length: 12 }, (_, i) => ({
    id: 100 + i,
    deck: "Bio",
    model: "Basic",
    fields: { Front: "enzyme", Back: "protein" },
    cards: [10],
  })),
];

describe("buildSnapshot", () => {
  it("detects decks, merges keys across decks and keeps gloss/article", async () => {
    const anki = new AnkiConnectClient({ fetch: fakeAnki(notes) });
    const snap = await buildSnapshot({
      anki,
      lang: "nl",
      detect,
      analyzeTerms,
      decks: ["NL", "Freq", "Bio"],
      now: NOW,
    });
    expect(snap.sources.map((s) => s.deck).sort()).toEqual(["Freq", "NL"]);
    const byKey = new Map(snap.entries.map((e) => [e.key, e]));
    const fiets = byKey.get("fiets")!;
    expect(fiets.state).toBe("known");
    expect(fiets.decks.sort()).toEqual(["Freq", "NL"]);
    expect(fiets.noteIds.sort()).toEqual([1, 4]);
    expect(fiets.article).toBe("de");
    expect(fiets.gloss).toBe("bike");
    expect(fiets.sentence).toBe("De fiets is rood.");
    expect(fiets.sentenceTranslation).toBe("The bike is red.");
    expect(byKey.get("lopen")!.sentence).toBe("Wij lopen.");
    expect(byKey.get("lopen")!.sentenceTranslation).toBe("We walk.");
    expect(byKey.get("gezellig")!.sentence).toBeUndefined();
    expect(snap.sources.find((x) => x.deck === "NL")!.sentenceTranslationField).toBe("ZinEN");
    expect(byKey.get("lopen")!.state).toBe("learning");
    expect(byKey.get("huis")!.state).toBe("unknown");
    expect(byKey.get("ze")?.state).toBe("unknown"); // alias
    expect(snap.reviewedCards).toBe(4);
    expect(snap.fsrsCards).toBe(0);
  });

  it("fails clearly when no target-language deck exists", async () => {
    const anki = new AnkiConnectClient({ fetch: fakeAnki(notes.filter((n) => n.deck === "Bio")) });
    await expect(buildSnapshot({ anki, lang: "nl", detect, analyzeTerms })).rejects.toThrow(
      /No nl vocabulary/,
    );
  });
});

describe("sentence translation pairing", () => {
  const mk = (id: number, word: string, zin: string, en: string): FakeNote => ({
    id,
    deck: "NL2",
    model: "Woord",
    fields: { Woord: word, Zin: zin, ZinEN: en },
    cards: [3],
    lastReview: NOW - DAY,
  });
  const source = {
    deck: "NL2",
    modelName: "Woord",
    noteCount: 2,
    wordField: "Woord",
    sentenceField: "Zin",
    glossField: null,
    sentenceTranslationField: "ZinEN",
    targetShare: 1,
    confidence: 1,
    score: 1,
    fields: [],
    examples: [],
  };

  it("drops the translation when sentence and translation do not line up", async () => {
    const anki = new AnkiConnectClient({
      fetch: fakeAnki([
        mk(1, "lopen", "Wij lopen. Echt waar.", "We walk."),
        mk(2, "fiets", "De fiets is rood.<br>Tweede.", "The bike is red.<br>Second."),
      ]),
    });
    const snap = await buildSnapshot({ anki, lang: "nl", detect, analyzeTerms, now: NOW }, [
      source,
    ]);
    const byKey = new Map(snap.entries.map((e) => [e.key, e]));
    expect(byKey.get("lopen")!.sentence).toBe("Wij lopen.");
    expect(byKey.get("lopen")!.sentenceTranslation).toBeUndefined();
    expect(byKey.get("fiets")!.sentenceTranslation).toBe("The bike is red.");
  });
});

describe("FSRS-6 preset decay", () => {
  const mk = (id: number, deck: string, word: string): FakeNote => ({
    id,
    deck,
    model: "Woord",
    fields: { Woord: word },
    cards: [30],
    lastReview: NOW - 365 * DAY,
  });
  const source = (deck: string) => ({
    deck,
    modelName: "Woord",
    noteCount: 1,
    wordField: "Woord",
    sentenceField: null,
    glossField: null,
    sentenceTranslationField: null,
    targetShare: 1,
    confidence: 1,
    score: 1,
    fields: [],
    examples: [],
  });
  const params6 = [...Array.from({ length: 20 }, () => 1), 0.1542];
  // AnkiConnect with the v1 API: every card has FSRS stability 30 d; getDeckConfig answers the
  // legacy preset JSON, or fails for decks missing from `configs`.
  const withV1 =
    (base: typeof fetch, configs: Record<string, unknown>): typeof fetch =>
    async (url, init) => {
      const body = JSON.parse(String(init?.body)) as unknown;
      if (String(url).endsWith("/api/v1")) {
        const reply = (c: { id: number; params?: { cardId?: string } }) => ({
          jsonrpc: "2.0",
          id: c.id,
          result: {
            type: "review",
            intervalDays: 30,
            fsrsMemory: { difficulty: 5, stabilityDays: 30 },
            desiredRetention: 0.9,
          },
        });
        const calls = body as { id: number }[];
        return new Response(
          JSON.stringify(Array.isArray(body) ? calls.map(reply) : reply(calls as never)),
        );
      }
      const { action, params } = body as { action: string; params: { deck?: string } };
      if (action === "getDeckConfig") {
        const conf = configs[params.deck ?? ""];
        return new Response(
          JSON.stringify(conf ? { result: conf, error: null } : { result: null, error: "boom" }),
        );
      }
      return base(url, init);
    };

  it("reads FSRS-6 cards with their preset's decay and others with 0.5", async () => {
    const anki = new AnkiConnectClient({
      fetch: withV1(
        fakeAnki([mk(1, "Six", "fiets"), mk(2, "Five", "lopen"), mk(3, "Err", "huis")]),
        {
          Six: { fsrsParams6: params6 },
          Five: { fsrsParams5: params6.slice(0, 19), fsrsParams6: [] },
        },
      ),
    });
    const snap = await buildSnapshot({ anki, lang: "nl", detect, analyzeTerms, now: NOW }, [
      source("Six"),
      source("Five"),
      source("Err"),
    ]);
    const byKey = new Map(snap.entries.map((e) => [e.key, e]));
    expect(snap.fsrsCards).toBe(3);
    expect(byKey.get("fiets")!.pKnown).toBeCloseTo(0.67, 2);
    expect(byKey.get("fiets")!.state).toBe("known");
    expect(byKey.get("lopen")!.pKnown).toBeCloseTo(0.51, 2);
    expect(byKey.get("lopen")!.state).toBe("learning");
    // A failed getDeckConfig keeps 0.5 and does not break the snapshot.
    expect(byKey.get("huis")!.pKnown).toBeCloseTo(0.51, 2);
  });
});
