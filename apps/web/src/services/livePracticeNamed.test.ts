import { type Exercise, STEP_OF, type Skill, UNGRADED } from "@app/core";
import { type AppEvent, contentHash } from "@app/db";
import { type NlpClient, type PracticeData, createPracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLiveDictionary } from "./liveDictionary.js";
import type { LivePracticeDeps } from "./livePractice.js";
import {
  AT_9,
  DAY,
  DAY0,
  FOUR,
  HOUR,
  answered,
  bare,
  cards,
  closeAll,
  neverAsked,
  stateSet,
  storyText,
  tappedFour,
  todaySetup,
  usedApp,
  waited,
} from "./todayTestKit.js";
import { tapped, textOf } from "./todayEvents.js";
import type { PracticeOptions } from "./types.js";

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
      ...liveDictionary(async (lemmas) =>
        Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: posOf(l), glosses: [`${l}-en`], article: null }]]),
        ),
      ).deps,
    },
  });
}

type Entries = Record<string, { pos: string; glosses: string[]; article: null }[]>;
type Lookup = (lemmas: string[]) => Promise<Entries>;

/**
 * The app's own dictionary over a pack and a server made of `lookup`. The pack lacks the words of
 * `lacks`; with `pack: "none"` the device can hold a pack and has none yet.
 */
function liveDictionary(
  lookup: Lookup,
  o: {
    pack?: "none" | "no such thing";
    lacks?: (word: string) => boolean;
    server?: Lookup;
  } = {},
) {
  const pack = vi.fn(async (words: string[]) =>
    o.pack === "none" ? null : lookup(words.filter((w) => !o.lacks?.(w))),
  );
  const server = vi.fn(async (_lang: string, words: string[]) => (o.server ?? lookup)(words));
  const live = createLiveDictionary({
    repo: { wordsByKeys: async () => [] } as never,
    lang: async () => "nl",
    nlp: async () => ({ gloss: server }) as unknown as NlpClient,
    ...(o.pack === "no such thing" ? {} : { localGloss: pack }),
  });
  return {
    pack,
    server,
    seedGlosses: live.seedGlosses,
    // The same two as in live.ts.
    deps: {
      dictionary: live.dictionaryFor,
      searchDictionary: (words: string[]) => live.dictionaryOnDevice(words, { orServer: true }),
    },
  };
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
    expect((await kit.services.slips("practice")).mistakes?.keys.sort()).toEqual([...named].sort());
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
  o: {
    english?: (key: string) => string;
    events?: AppEvent[];
    dictionary?: (lookup: Lookup) => ReturnType<typeof liveDictionary>["deps"];
    data?: PracticeData;
    /** The meaning on a word's card, for when the dictionary has none; absent: no meaning. */
    onCard?: (key: string) => string;
  } = {},
) {
  const posOfKey = (k: string) =>
    k.startsWith("bw") || k.startsWith("zz-bw") ? "adv" : k.startsWith("vnw") ? "pron" : "noun";
  const lookup: Lookup = async (lemmas) =>
    Object.fromEntries(
      lemmas
        .slice(0, MOST_AT_ONCE)
        .map((l) => [
          l,
          [{ pos: posOfKey(l), glosses: [o.english?.(l) ?? `${l}-en`], article: null }],
        ]),
    );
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
      data: o.data ?? data,
      ...(o.dictionary ?? ((lookup) => liveDictionary(lookup).deps))(lookup),
      composeGlosses: (info, entries) => ({
        glosses:
          entries?.flatMap((e) => e.glosses) ?? (info && o.onCard ? [o.onCard(info.key)] : []),
        article: undefined,
      }),
    },
  });
}

/** A read text of these words, all adverbs in it and five characters apart. */
const text = (content: string, words: readonly string[]): AppEvent[] => [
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
    tokens: words.map((text, i) => ({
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
];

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
      events: text(content, ["Laat", "vroeg"]),
    });
    for (const lesson of await lessons(kit, "bw")) expectChoice(lesson, "bw");
  });

  it("is asked above Understand with one other adverb only", async () => {
    const kit = await learning(["bw", ...list("aa", 60), "bwx"]);
    // Also with only the choices switched on, as the word has none.
    for (const lesson of await lessons(kit, "bw")) {
      const graded = lesson.filter((e) => !UNGRADED.has(e.kind));
      expect(graded.map((e) => e.key)).toEqual(["bw"]);
      expect(STEP_OF[graded[0]!.kind]).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the search for wrong choices and the dictionary", () => {
  // The lesson's own words are the first 40 by key, so the "zz" words are only searched.
  const words = ["bw", ...list("aa", 60), ...list("bwx", 3), ...list("zz", 5)];
  const zz = (w: string) => w.startsWith("zz");
  const searched = (calls: readonly (readonly string[])[]) =>
    calls.filter((c) => c.includes("zz0")).length;

  async function twoLessons(o: Parameters<typeof liveDictionary>[1]) {
    let dictionary!: ReturnType<typeof liveDictionary>;
    const kit = await learning(words, {
      dictionary: (lookup) => (dictionary = liveDictionary(lookup, o)).deps,
    });
    for (let i = 0; i < 2; i++) {
      const lesson = await kit.services.startPractice({ keys: ["bw"] });
      const graded = lesson.filter((e) => !UNGRADED.has(e.kind));
      expect(graded.map((e) => e.key)).toEqual(["bw"]);
      expect(STEP_OF[graded[0]!.kind]).toBeLessThan(3);
    }
    return dictionary;
  }

  it("sends nothing to the server for words the pack lacks, and looks each up once", async () => {
    const away = async (): Promise<Entries> => {
      throw new Error("away");
    };
    const { pack, server } = await twoLessons({ lacks: zz, server: away });
    expect(server).not.toHaveBeenCalled();
    expect(searched(pack.mock.calls.map((c) => c[0]))).toBe(1);
  });

  it.each(["none", "no such thing"] as const)(
    "asks the server once per word without a pack (%s)",
    async (pack) => {
      const { server } = await twoLessons({ pack });
      expect(searched(server.mock.calls.map((c) => c[1]))).toBe(1);
    },
  );

  it("reads the learner's texts once for a lesson that searches", async () => {
    const kit = await learning(words);
    const texts = vi.spyOn(kit.repo, "listTexts");
    await kit.services.startPractice({ keys: ["bw"] });
    expect(texts).toHaveBeenCalledTimes(1);
  });
});

describe("a named word and a language server that does not answer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** When the client gives a request up (NlpClient). */
  const GIVEN_UP = 120_000;
  /** What the search for wrong choices may add to the wait. */
  const LIMIT = 5000;
  const CHOICES: Skill[] = ["recognition"];

  const after = <T>(ms: number, answer: () => T) =>
    new Promise<T>((resolve, reject) =>
      setTimeout(() => {
        try {
          resolve(answer());
        } catch (e) {
          reject(e as Error);
        }
      }, ms),
    );
  const noAnswer = (): never => {
    throw new Error("no answer");
  };

  /** The app's dictionary and practice data over one server where each request takes `ms`. */
  async function slow(
    words: readonly string[],
    o: Omit<NonNullable<Parameters<typeof liveDictionary>[1]>, "server"> = {},
    ms = GIVEN_UP,
    answers = false,
  ) {
    let dictionary!: ReturnType<typeof liveDictionary>;
    const request = vi.fn(() => after(ms, answers ? () => ({}) : noAnswer));
    const client = { url: "x", forms: request, sentences: request, similar: request };
    const kit = await learning(words, {
      // The text says that "bw" is an adverb, also when no dictionary answers.
      events: words.includes("bw") ? text("bw.", ["bw"]) : [],
      onCard: (key) => `${key}-en`,
      data: createPracticeData(() => client as unknown as NlpClient),
      dictionary: (lookup) => {
        const server: Lookup = async (ws) => {
          const found = await lookup(ws);
          return after(ms, answers ? () => found : noAnswer);
        };
        return (dictionary = liveDictionary(lookup, Object.assign(o, { server }))).deps;
      },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const start = (key: string, skills?: Skill[]) =>
      waited(() => kit.services.startPractice({ keys: [key], ...(skills ? { skills } : {}) }));
    return { kit, dictionary, request, start };
  }
  const graded = (lesson: readonly Exercise[]) => lesson.filter((e) => !UNGRADED.has(e.kind));

  const lacks = (w: string) => w.startsWith("aa1");
  // With the waits for the named word itself: its meaning, then its forms and sentences together.
  const DEVICES = [
    ["no pack yet", { pack: "none" }, 2],
    ["no pack possible", { pack: "no such thing" }, 2],
    ["a pack that lacks some words", { lacks }, 1],
  ] as const;
  const LISTS = [
    // More than one batch of the search, for a word with two others of its sort at the end.
    ["an adverb among 1,600 nouns", "bw", ["bw", ...list("aa", 1600), ...list("zz-bwx", 3)]],
    ["a noun among 60 nouns", "zz", ["zz", ...list("aa", 60)]],
    // Three wrong choices are one short, so the lesson asks the server for similar words.
    ["an adverb with two others", "bw", ["bw", ...list("aa", 60), ...list("bwx", 2)]],
  ] as const;

  it.each(
    DEVICES.flatMap(([device, o, own]) =>
      LISTS.flatMap(([name, key, words]) =>
        [undefined, CHOICES].map((skills) => ({ device, o, own, name, key, words, skills })),
      ),
    ),
  )(
    "waits at most 5 s longer than for the named word: $device, $name, skills $skills",
    async ({ o, own, key, words, skills }) => {
      const { start } = await slow(words, { ...o });
      const { ms, result } = await start(key, skills);
      expect(ms).toBeLessThanOrEqual(own * GIVEN_UP + LIMIT);
      if (!skills) expect(graded(result).map((e) => e.key)).toEqual([key]);
    },
  );

  it.each([undefined, CHOICES])(
    "still finds the wrong choices in the pack, skills %s",
    async (skills) => {
      const { start } = await slow(["bw", ...list("aa", 1600), ...list("zz-bwx", 3)], { lacks });
      const { result } = await start("bw", skills);
      expect(graded(result).map((e) => STEP_OF[e.kind] < 3)).toEqual([true]);
    },
  );

  it("asks no further batch after the limit, and leaves no timer behind", async () => {
    const { start, dictionary } = await slow(["bw", ...list("aa", 1600)], { pack: "none" });
    await start("bw");
    const calls = dictionary.server.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60 * GIVEN_UP);
    expect(dictionary.server).toHaveBeenCalledTimes(calls);
    // The named word, the words that come along and one batch at most.
    expect(calls).toBeLessThanOrEqual(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind when everything is answered in time", async () => {
    const { start } = await slow(["bw", ...list("aa", 60), ...list("bwx", 3)], {}, 100, true);
    await start("bw");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not change the lesson with a late answer, and uses it in the next one", async () => {
    // Few enough that all come along, so one answer has them all.
    const words = ["bw", ...list("aa", 20), ...list("bwx", 3)];
    const { start } = await slow(words, { pack: "none" }, LIMIT + 3000, true);
    const { result: lesson } = await start("bw");
    const before = structuredClone(lesson);
    expect(graded(lesson).map((e) => STEP_OF[e.kind] >= 3)).toEqual([true]);
    await vi.advanceTimersByTimeAsync(GIVEN_UP);
    expect(lesson).toEqual(before);
    const { result: next } = await start("bw");
    expect(graded(next).map((e) => STEP_OF[e.kind] < 3)).toEqual([true]);
  });

  it("finds the wrong choices in a pack that arrives after a lesson without one", async () => {
    const o: { pack?: "none" } = { pack: "none" };
    const { start, dictionary } = await slow(["bw", ...list("aa", 60), ...list("bwx", 3)], o);
    // A text brought the meaning of one word, so the dictionary has an answer without the server.
    dictionary.seedGlosses({ aa50: [{ pos: "noun", glosses: ["seeded"], article: null }] });
    await start("bw");
    await vi.advanceTimersByTimeAsync(GIVEN_UP);
    delete o.pack;
    const { result } = await start("bw");
    expect(graded(result).map((e) => STEP_OF[e.kind] < 3)).toEqual([true]);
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

const HEARD = new Set(["dictation", "listen-build"]);

describe("which named words can be asked", () => {
  it("a word without English and without a sentence cannot be asked", async () => {
    const kit = await todaySetup({
      events: [
        ...usedApp(),
        ...textOf("t1", 400),
        ...tapped("t1", ["gracht", "markt"], AT_9 - HOUR),
      ],
      practice: bare(["markt"]),
    });
    expect(await kit.practice.askableKeys(["gracht", "markt"], "t1")).toEqual(new Set(["gracht"]));
    expect(await kit.practice.startPractice({ keys: ["markt"] })).toEqual([]);
  });

  it("with a Dutch voice the same word can be asked: you hear it and type it", async () => {
    const kit = await todaySetup({
      events: [...usedApp(), ...textOf("t1", 400), ...tapped("t1", ["markt"], AT_9 - HOUR)],
      practice: { ...bare(["markt"]), canHear: async () => true },
    });
    expect(await kit.practice.askableKeys(["markt"], "t1")).toEqual(new Set(["markt"]));
    expect((await kit.practice.startPractice({ keys: ["markt"] })).map((e) => e.kind)).toEqual([
      "dictation",
    ]);
  });

  /** "markt" tapped in t1, where the other words of its sentence are known. */
  const inStory = [
    ...usedApp(),
    ...storyText("t1", "De markt is vandaag open."),
    ...["de", "zijn", "vandaag", "open"].map((k) => stateSet(k, "known")),
    ...tapped("t1", ["markt"], AT_9 - HOUR),
  ];

  it("a word without English that has a sentence in its text can be asked", async () => {
    const kit = await todaySetup({ events: inStory, practice: bare(["markt"]) });
    const can = await kit.practice.askableKeys(["markt"], "t1");
    const lesson = await kit.practice.startPractice({ keys: ["markt"] });
    expect([can.has("markt"), lesson.length > 0]).toEqual([true, true]);
  });

  it("its text counts in the lesson too when 15 newer texts came after it", async () => {
    const newer = Array.from({ length: 16 }, (_, i) => storyText(`u${i}`, `Tekst nummer ${i}.`));
    const kit = await todaySetup({
      events: [...inStory, ...newer.flat()],
      practice: bare(["markt"]),
    });
    expect(await kit.practice.askableKeys(["markt"])).toEqual(new Set());
    expect(await kit.practice.askableKeys(["markt"], "t1")).toEqual(new Set(["markt"]));
    expect(asked(await kit.practice.startPractice({ keys: ["markt"] }))).toEqual(["markt"]);
  });

  it.each<[string, PracticeOptions, Partial<LivePracticeDeps>]>([
    ["all on", {}, {}],
    ["only Listening on", { skills: ["listening"] as Skill[] }, {}],
    [
      "no Dutch voice",
      { skills: ["recognition"] as Skill[], noVoice: true },
      { canHear: async () => false },
    ],
    ["no Dutch voice, unknown to the screen", {}, { canHear: async () => false }],
  ])(
    "every word that can be asked has an exercise in its lesson: %s",
    async (_name, opts, deps) => {
      const kit = await todaySetup({ events: tappedFour(), practice: deps });
      const keys = [...(await kit.practice.askableKeys(FOUR, "t1"))];
      expect(keys).toHaveLength(4);
      const lesson = await kit.services.startPractice({ keys, size: keys.length, ...opts });
      expect(asked(lesson)).toEqual([...keys].sort());
      if ("canHear" in deps) expect(lesson.every((e) => !HEARD.has(e.kind))).toBe(true);
    },
  );

  it("no server, no translation, and no text for words with English", async () => {
    const kit = await todaySetup({
      events: tappedFour(),
      practice: {
        data: neverAsked(),
        translate: () => Promise.reject(new Error("asked")),
        canHear: async () => false,
      },
    });
    const texts = vi.spyOn(kit.repo, "getTexts");
    expect((await kit.practice.askableKeys(FOUR, "t1")).size).toBe(4);
    expect(texts).not.toHaveBeenCalled();
  });

  it("a switch that is off is passed over while the word has another kind", async () => {
    const kit = await todaySetup({ events: tappedFour() });
    const skills: Skill[] = ["recognition"];
    const lesson = await kit.services.startPractice({ keys: FOUR, size: 4, skills });
    expect(asked(lesson)).toHaveLength(4);
    expect(lesson.every((e) => e.skill === "recognition")).toBe(true);
  });

  it("asks every named word by default, also more than ten", async () => {
    const words = list("woord", 14);
    const kit = await learning(words);
    expect(asked(await kit.services.startPractice({ keys: words }))).toHaveLength(14);
  });
});
