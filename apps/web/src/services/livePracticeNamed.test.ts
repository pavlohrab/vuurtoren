import { type Exercise, type Skill, UNGRADED } from "@app/core";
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
