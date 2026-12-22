import { type Exercise, STEP_OF, type Skill, UNGRADED } from "@app/core";
import { type AppEvent, contentHash } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it } from "vitest";
import { AT_9, DAY, DAY0, answered, cards, closeAll, todaySetup, usedApp } from "./todayTestKit.js";

afterEach(closeAll);

/** Five words of each sort. A "bare" word is in no sentence. */
const SORTS = {
  noun: ["huis", "boek", "tafel", "stoel", "fiets"],
  verb: ["lopen", "maken", "werken", "spelen", "kijken"],
  adjective: ["groot", "klein", "mooi", "snel", "warm"],
  bare: ["gauw", "soms", "vaak", "graag", "bijna"],
};
type Sort = keyof typeof SORTS;
const POS: Record<Sort, string> = { noun: "noun", verb: "verb", adjective: "adj", bare: "adverb" };
/** Words with a card that no test names: three of each sort, for a choice among its own kind. */
const NEIGHBOURS: Record<Sort, string[]> = {
  noun: ["kaas", "melk", "brood"],
  verb: ["bellen", "fietsen", "zwemmen"],
  adjective: ["koud", "duur", "nieuw"],
  bare: ["straks", "nooit", "alvast"],
};
const sorts = Object.keys(SORTS) as Sort[];

const posOf = (lemma: string) => {
  const sort = sorts.find((s) => SORTS[s].includes(lemma) || NEIGHBOURS[s].includes(lemma));
  return sort ? POS[sort] : "noun";
};

const data = {
  degraded: () => false,
  forms: async () => ({}),
  similar: async () => ({}),
  sentences: async (_l: string, lemmas: string[]) =>
    Object.fromEntries(
      lemmas
        .filter((l) => !SORTS.bare.includes(l))
        .map((l) => [
          l,
          [
            {
              text: `Wij zien ${l} niet.`,
              translation: `We do not see ${l}.`,
              target: [9, 9 + l.length],
              source: "tatoeba",
            },
          ],
        ]),
    ),
} as unknown as PracticeData;

/** Every word has a started card and is being learned; the named ones were missed once today. */
function missed(
  named: readonly string[],
  neighbours: readonly string[] = Object.values(NEIGHBOURS).flat(),
) {
  const all = [...named, ...neighbours];
  return todaySetup({
    starter: [],
    events: [
      ...usedApp(),
      cards(
        all.map((key, i) => ({ key, id: 10 + i, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY })),
      ),
      ...all.map((key) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key,
        state: "learning" as const,
      })),
      ...named.map((key) => answered(key, AT_9 - 60_000, { correct: false })),
    ],
    practice: {
      data,
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: posOf(l), glosses: [`${l}-en`], article: null }]]),
        ),
    },
  });
}

const asked = (xs: readonly Exercise[]) =>
  [...new Set(xs.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key))].sort();

const CASES = sorts.flatMap((sort) =>
  [1, 2, 5].flatMap((n) => [false, true].map((plan) => [n, sort, plan] as const)),
);

describe("a lesson of named words that have a card (review of Task 39)", () => {
  it.each(CASES)("asks %i named %s word(s), plan for the day: %s", async (n, sort, plan) => {
    const named = SORTS[sort].slice(0, n);
    const kit = await missed(named);
    if (plan) await kit.services.today();
    expect((await kit.services.lessonSources!(null)).mistakes.sort()).toEqual([...named].sort());
    const lesson = await kit.services.startPractice({ keys: named });
    // All of them, and no neighbour: those only give wrong choices.
    expect(asked(lesson)).toEqual([...named].sort());
  });

  it.each(CASES)(
    "asks %i named %s word(s) by choice, plan for the day: %s",
    async (n, sort, plan) => {
      const named = SORTS[sort].slice(0, n);
      const kit = await missed(named);
      if (plan) await kit.services.today();
      const skills: Skill[] = ["recognition", "recall"];
      const lesson = await kit.services.startPractice({ keys: named, skills });
      expect(asked(lesson)).toEqual([...named].sort());
    },
  );

  // No other word of its sort: there is no choice to make, so it is typed.
  it.each(sorts.flatMap((sort) => [false, true].map((plan) => [sort, plan] as const)))(
    "asks a %s word that is the only one of its sort, plan for the day: %s",
    async (sort, plan) => {
      const named = SORTS[sort].slice(0, 1);
      const kit = await missed(named, []);
      if (plan) await kit.services.today();
      expect(asked(await kit.services.startPractice({ keys: named }))).toEqual(named);
    },
  );
});

/** The most words a dictionary looks up in one call, on the device and on the server. */
const MOST_AT_ONCE = 2000;

/**
 * Words that are being learned and have a card. The keys say the sort ("bw3" is an adverb) and
 * all but `bare` have a sentence; `english` gives a word another meaning than its own.
 */
function learning(
  words: readonly string[],
  o: { english?: (key: string) => string; events?: AppEvent[] } = {},
) {
  const posOfKey = (k: string) =>
    k.startsWith("bw") ? "adv" : k.startsWith("vnw") ? "pron" : "noun";
  return todaySetup({
    starter: [],
    events: [
      ...usedApp(),
      cards(
        words.map((key, i) => ({ key, id: 10 + i, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY })),
      ),
      ...words.map((key) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key,
        state: "learning" as const,
      })),
      ...(o.events ?? []),
    ],
    practice: {
      data,
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas
            .slice(0, MOST_AT_ONCE)
            .map((l) => [
              l,
              [{ pos: posOfKey(l), glosses: [o.english?.(l) ?? `${l}-en`], article: null }],
            ]),
        ),
      composeGlosses: (_info, entries) => ({
        glosses: entries?.flatMap((e) => e.glosses) ?? [],
        article: undefined,
      }),
    },
  });
}

const list = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("a named word whose sort is rare among the learner's words", () => {
  /** The lesson of one named word, and the same with only the skills that are choices. */
  async function lessons(kit: Awaited<ReturnType<typeof todaySetup>>, key: string) {
    const skills: Skill[] = ["recognition"];
    return [
      await kit.services.startPractice({ keys: [key] }),
      await kit.services.startPractice({ keys: [key], skills }),
    ];
  }
  /** Asks the word, and no word that came along, at Understand. */
  function expectChoice(lesson: readonly Exercise[], key: string) {
    const graded = lesson.filter((e) => !UNGRADED.has(e.kind));
    expect(graded.map((e) => e.key)).toEqual([key]);
    expect(STEP_OF[graded[0]!.kind]).toBeLessThan(3);
  }

  it.each([false, true])(
    "is a choice: an adverb among 60 nouns with 3 other adverbs, plan for the day: %s",
    async (plan) => {
      const kit = await learning(["bw", ...list("aa", 60), ...list("bwx", 3)]);
      if (plan) await kit.services.today();
      for (const lesson of await lessons(kit, "bw")) expectChoice(lesson, "bw");
    },
  );

  it("is a choice in the day's lesson too", async () => {
    const kit = await learning(["bw", ...list("aa", 60), ...list("bwx", 3)]);
    await kit.services.today();
    const { plan } = (await kit.repo.planAt("nl", AT_9))!;
    // The card of "bw".
    expectChoice(await kit.services.lessonFromRefs(["c:10"], plan), "bw");
  });

  it("is a choice: a pronoun in a list of 1,500 words", async () => {
    const kit = await learning(["vnw", ...list("aa", 1490), ...list("vnwx", 9)]);
    for (const lesson of await lessons(kit, "vnw")) expectChoice(lesson, "vnw");
  });

  it("is a choice with more words than the dictionary looks up at once", async () => {
    const kit = await learning(["vnw", ...list("aa", MOST_AT_ONCE + 100), ...list("vnwx", 3)]);
    for (const lesson of await lessons(kit, "vnw")) expectChoice(lesson, "vnw");
  });

  it("is a choice when most others of its sort mean the same", async () => {
    const same = list("bwa", 10);
    const kit = await learning(["bw", ...list("aa", 60), ...same, ...list("bwx", 2)], {
      english: (k) => (k === "bw" || same.includes(k) ? "soon" : `${k}-en`),
    });
    for (const lesson of await lessons(kit, "bw")) {
      expectChoice(lesson, "bw");
      expect(lesson.flatMap((e) => e.choices ?? []).filter((c) => same.includes(c))).toEqual([]);
    }
  });

  it("takes the sort of the others from the texts they are in", async () => {
    // The dictionary has these two as nouns; in the text they are adverbs.
    const content = "Laat vroeg.";
    const kit = await learning(["bw", ...list("aa", 60), "laat", "vroeg"], {
      events: [
        {
          type: "TextImported",
          textId: "t",
          title: "t",
          lang: "nl",
          content,
          source: { kind: "paste" },
        } as AppEvent,
        {
          type: "TextAnalyzed",
          textId: "t",
          contentHash: contentHash(content),
          tokens: ["Laat", "vroeg"].map((text, i) => ({
            i,
            text,
            lemma: text.toLowerCase(),
            alt_lemmas: [],
            pos: "ADV",
            morph: "",
            dep: "",
            head: i,
            sent: 0,
            start: i * 5,
            end: i * 5 + text.length,
            is_word: true,
            particle_of: null,
            zipf: 4,
          })),
        } as unknown as AppEvent,
      ],
    });
    for (const lesson of await lessons(kit, "bw")) expectChoice(lesson, "bw");
  });

  it("is asked above Understand with one other adverb only", async () => {
    const kit = await learning(["bw", ...list("aa", 60), "bwx"]);
    const [lesson, choicesOnly] = await lessons(kit, "bw");
    const graded = lesson!.filter((e) => !UNGRADED.has(e.kind));
    expect(graded.map((e) => e.key)).toEqual(["bw"]);
    expect(STEP_OF[graded[0]!.kind]).toBeGreaterThanOrEqual(3);
    expect(choicesOnly).toEqual([]);
  });
});

describe("the count of words with a card", () => {
  it("is given for a learner who only reviewed", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [cards([{ key: "kaas", id: 10, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY }])],
    });
    expect(await kit.services.practiceOverview()).toMatchObject({
      due: 0,
      newAvailable: 0,
      learned: 0,
      lastSession: null,
      cardWords: 1,
    });
  });

  it("is 0 for someone new, whose cards have not started", async () => {
    const kit = await todaySetup();
    expect(await kit.services.practiceOverview()).toMatchObject({ cardWords: 0 });
  });

  it("is 0 in Anki mode", async () => {
    const kit = await todaySetup({
      starter: [],
      profile: { mode: "connected" },
      events: [cards([{ key: "kaas", id: 10, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY }])],
    });
    expect(await kit.services.practiceOverview()).toMatchObject({ cardWords: 0 });
  });
});
