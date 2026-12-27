/** What the app says can be asked is what the lessons then ask. */
import {
  ALL_SKILLS,
  type DayPlan,
  type Exercise,
  type ItemRef,
  type Skill,
  UNGRADED,
  answerRefs,
  createRng,
  ref,
} from "@app/core";
import type { AppEvent, SqlDriver } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LivePracticeDeps } from "./livePractice.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  answer,
  answered,
  bare,
  cards,
  closeAll,
  dueItems,
  neverAsked,
  stateSet,
  storyText,
  sync,
  todaySetup,
  usedApp,
  waited,
  withoutEnglish,
  startAny,
} from "./todayTestKit.js";
import { tapped } from "./todayEvents.js";

afterEach(closeAll);

const list = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const graded = (xs: readonly Exercise[]) => xs.filter((e) => !UNGRADED.has(e.kind));
const keysOf = (xs: readonly Exercise[]) => new Set(graded(xs).map((e) => e.key));
/** The refs an exercise of the day stands for, its card's too. */
const refsDone = (e: Exercise): ItemRef[] => [
  ...answerRefs(e),
  ...(e.cardId === undefined ? [] : [ref.card(e.cardId)]),
];
/** A plan of now with these refs in one step. */
const planOf = (items: ItemRef[]): DayPlan =>
  ({
    v: 1,
    day: DAY0,
    dayEnd: DAY0 + DAY,
    stop: "A1",
    minutes: 10,
    steps: [{ kind: "words", items }],
  }) as unknown as DayPlan;

/** A learner made up from `seed`: 16 words, each with or without English, a card and a sentence. */
function learner(seed: number) {
  const rng = createRng(seed);
  const one = <T>(of: readonly T[]): T => of[Math.floor(rng() * of.length)]!;
  const chance = (p: number) => rng() < p;
  const words = list("woord", 16).map((key, i) => ({
    key,
    english: chance(0.4),
    card: chance(0.25),
    sentence: one(["none", "none", "easy", "long", "hard", "ai"] as const),
    ref: one(["x", "x", "xx", "n", "k"] as const),
    id: 100 + i,
  }));
  const has = (key: string) => words.find((w) => w.key === key);
  const text = {
    none: () => "",
    ai: () => "",
    easy: (k: string) => `Wij zien nu ${k} weer. `,
    hard: (k: string) => `Stroeve kwasten tergen ${k} vergeefs. `,
    long: (k: string) =>
      `Wij zien nu daar en hier en weer en toen en nu en daar ${k} en ook niet weer. `,
  };
  const voice = chance(0.35);
  const speaks = chance(0.2);
  const server = one(["away", "away", "there"] as const);
  const pack = chance(0.8);
  const dictionary: LivePracticeDeps["dictionary"] = async (lemmas) =>
    Object.fromEntries(
      lemmas
        .filter((l) => has(l)?.english ?? true)
        .map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
    );
  const events: AppEvent[] = [
    ...usedApp(),
    ...["wij", "zien", "nu", "weer", "daar", "hier"].map((k) => stateSet(k, "known")),
    cards(
      words
        .filter((w) => w.card)
        .map((w) => ({ key: w.key, id: w.id, due: DAY0 - HOUR, lastReview: DAY0 - 9 * DAY })),
    ),
    ...words
      .filter((w) => w.ref === "k")
      .map((w) => ({ ...stateSet(w.key, "known"), at: DAY0 - DAY }) as AppEvent),
    ...words
      .filter((w) => !w.card && w.ref.startsWith("x"))
      .flatMap((w) => dueItems(1, DAY0 - HOUR, [w.key])),
    ...storyText("t1", words.map((w) => text[w.sentence](w.key)).join("") || "Niets."),
    ...words
      .filter((w) => w.sentence === "ai")
      .map(
        (w) =>
          ({
            type: "SentencesGenerated",
            lang: "nl",
            key: w.key,
            provider: "p",
            model: "m",
            sentences: [{ text: `Wij zien ${w.key} hier.`, target: [9, 9 + w.key.length] }],
          }) as unknown as AppEvent,
      ),
    ...tapped(
      "t1",
      words.map((w) => w.key),
      AT_9 - HOUR,
    ),
  ];
  const refs = words.flatMap((w): ItemRef[] => {
    if (w.card) return [ref.card(w.id)];
    if (w.ref === "n") return [ref.newWord(w.key)];
    if (w.ref === "k") return [ref.known(w.key)];
    return w.ref === "x"
      ? [ref.item(w.key, "recall")]
      : [ref.item(w.key, "recall"), ref.item(w.key, "form")];
  });
  const kit: Kit = {
    starter: [],
    events,
    practice: {
      dictionary: pack || server === "there" ? dictionary : async () => ({}),
      dictionaryHere: async (lemmas) => ({ found: pack ? await dictionary(lemmas) : {}, pack }),
      canHear: async () => voice,
      canListen: async () => speaks,
      data:
        server === "away"
          ? ({
              degraded: () => true,
              forms: async () => ({}),
              similar: async () => ({}),
              sentences: async () => ({}),
            } as unknown as PracticeData)
          : ({
              ...bare([]).data!,
              sentences: async (_l: string, lemmas: string[]) =>
                Object.fromEntries(
                  lemmas.map((l) => [
                    l,
                    [{ text: `Wij zien ${l} hier.`, target: [9, 9 + l.length], source: "tatoeba" }],
                  ]),
                ),
            } as unknown as PracticeData),
      ...(chance(0.5)
        ? {
            aiUse: { ready: () => true, check: () => Promise.reject(new Error("asked")) },
            aiSentences: { ready: () => true, fill: () => Promise.reject(new Error("asked")) },
          }
        : {}),
    },
  };
  const off = ALL_SKILLS.filter(() => chance(0.4));
  return { kit, refs, keys: words.map((w) => w.key), off, noVoice: !voice && chance(0.5), server };
}

describe("what the app says can be asked is what the lessons ask", () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

  it.each(SEEDS)("the day's list, learner %i", async (seed) => {
    const { kit: o, refs, off, noVoice, server } = learner(seed);
    const kit = await todaySetup(o);
    const plan = planOf(refs);
    const opts = { off, ...(noVoice ? { noVoice } : {}) };
    const said = await kit.practice.askableRefs(refs, opts);
    const lesson = graded(await kit.practice.lessonFromRefs(refs, plan, opts));
    const given = new Set(lesson.flatMap(refsDone).filter((r) => refs.includes(r)));
    // Only a server that knows more than the device can add to it.
    if (server === "away") expect(given).toEqual(said);
    else expect([...said].filter((r) => !given.has(r))).toEqual([]);
  });

  it.each(SEEDS)("named words, learner %i", async (seed) => {
    const { kit: o, keys, off, noVoice, server } = learner(seed);
    const kit = await todaySetup(o);
    const said = await kit.practice.askableKeys(keys, "t1");
    const skills = ALL_SKILLS.filter((s) => !off.includes(s) && !(noVoice && s === "listening"));
    const opts = { skills, ...(noVoice ? { noVoice } : {}) };
    const lesson = await kit.services.startPractice({ keys: [...said], size: said.size, ...opts });
    expect(keysOf(lesson)).toEqual(said);
    const all = keysOf(await kit.services.startPractice({ keys, size: keys.length, ...opts }));
    if (server === "away") expect(all).toEqual(said);
    // What the server added is counted from then on.
    expect(await kit.practice.askableKeys(keys, "t1")).toEqual(all);
  });

  it("the made-up learners have words of both sorts", async () => {
    let [can, cannot] = [0, 0];
    for (const seed of SEEDS) {
      const { kit: o, keys } = learner(seed);
      const said = (await (await todaySetup(o)).practice.askableKeys(keys, "t1")).size;
      can += said;
      cannot += keys.length - said;
    }
    expect(can).toBeGreaterThan(150);
    expect(cannot).toBeGreaterThan(80);
  });
});

describe("a server that is away or does not answer", () => {
  const events = [...usedApp(), ...dueItems(3, DAY0 - HOUR, ["a", "b", "leeg"])];
  const refs = ["a", "b", "leeg"].map((k) => ref.item(k, "recall"));

  it("is not waited for, and what it says later counts at the next look", async () => {
    const said: Record<string, unknown> = {};
    let answer!: () => void;
    const searchDictionary = vi.fn(
      () =>
        new Promise<never>((done) => {
          answer = () => {
            said.a = [{ pos: "noun", glosses: ["a-en"], article: null }];
            done({} as never);
          };
        }),
    );
    const never = () => new Promise<never>(() => undefined);
    const kit = await todaySetup({
      starter: [],
      events,
      practice: {
        dictionary: never,
        searchDictionary,
        dictionaryHere: async () => ({ found: said as never, pack: false }),
        data: { degraded: () => false, forms: never, similar: never, sentences: never } as never,
        translate: never,
        canHear: async () => false,
      },
    });
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set());
    // Two looks at once ask once.
    await kit.practice.askableRefs(refs);
    expect(searchDictionary).toHaveBeenCalledTimes(1);
    answer();
    await new Promise((done) => setImmediate(done));
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set([refs[0]]));
  });
});

describe("what is kept about a word follows what changes", () => {
  const events = [
    ...usedApp(),
    ...["wij", "zien", "nu", "weer"].map((k) => stateSet(k, "known")),
    ...storyText("t1", "Wij zien nu markt weer. Wij zien nu niets."),
    ...dueItems(2, DAY0 - HOUR, ["markt", "leeg"]),
  ];
  const refs = ["markt", "leeg"].map((k) => ref.item(k, "recall"));
  const [markt, leeg] = refs as [ItemRef, ItemRef];
  const start = async (o: Partial<LivePracticeDeps> = {}) => {
    const kit = await todaySetup({
      starter: [],
      events,
      practice: { ...bare(["markt", "leeg"]), ...o },
    });
    const look = (opts = {}) => kit.practice.askableRefs(refs, opts);
    return { kit, look };
  };

  it("a voice that comes and goes, on the device or for the screen", async () => {
    let voice = false;
    const { look } = await start({ canHear: async () => voice });
    expect(await look()).toEqual(new Set([markt]));
    voice = true;
    expect(await look()).toEqual(new Set(refs));
    expect(await look({ noVoice: true })).toEqual(new Set([markt]));
    voice = false;
    expect(await look()).toEqual(new Set([markt]));
  });

  it("a word that is ignored, or gets English on a card", async () => {
    const { kit, look } = await start();
    expect(await look()).toEqual(new Set([markt]));
    await kit.repo.append(stateSet("markt", "ignored"));
    expect(await look()).toEqual(new Set());
    await kit.repo.append(cards([{ key: "leeg", id: 9 }]));
    expect(await look()).toEqual(new Set([leeg]));
  });

  it("a card that is suspended is not asked by the day, its word can be named", async () => {
    const of = async (suspended: boolean) => {
      const kit = await todaySetup({
        starter: [],
        events: [...usedApp(), cards([{ key: "markt", id: 9, due: DAY0 - HOUR, suspended }])],
        practice: bare([]),
      });
      const card = [ref.card(9)];
      return {
        said: (await kit.practice.askableRefs(card)).size,
        asked: graded(await kit.practice.lessonFromRefs(card, planOf(card))).length,
        named: (await kit.practice.askableKeys(["markt"])).size,
      };
    };
    expect(await of(false)).toEqual({ said: 1, asked: 1, named: 1 });
    expect(await of(true)).toEqual({ said: 0, asked: 0, named: 1 });
  });

  it("a word of its sentence that is not known any more", async () => {
    const { kit, look } = await start();
    expect(await look()).toEqual(new Set([markt]));
    for (const k of ["wij", "zien", "weer"]) await kit.repo.append(stateSet(k, "learning"));
    expect(await look()).toEqual(new Set());
    expect(graded(await kit.practice.lessonFromRefs(refs, planOf(refs)))).toEqual([]);
  });

  it("a new sentence of the AI, and a new text", async () => {
    const { kit, look } = await start();
    await look();
    await kit.repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "leeg",
      provider: "p",
      model: "m",
      sentences: [{ text: "Wij zien leeg weer.", target: [9, 13] }],
    } as unknown as AppEvent);
    expect(await look()).toEqual(new Set(refs));
    const other = await start();
    await other.look();
    for (const e of storyText("t2", "Wij zien nu leeg weer.")) await other.kit.repo.append(e);
    expect(await other.look()).toEqual(new Set(refs));
  });

  it("an AI that is switched on gives no word an exercise it did not have", async () => {
    let ready = false;
    const { kit, look } = await start({
      aiUse: { ready: () => ready, check: () => Promise.reject(new Error("asked")) },
    });
    expect(await look()).toEqual(new Set([markt]));
    ready = true;
    expect(await look()).toEqual(new Set([markt]));
    expect(keysOf(await kit.services.startPractice({ keys: ["markt", "leeg"] }))).toEqual(
      new Set(["markt"]),
    );
  });

  it("what a sync brings", async () => {
    const { kit, look } = await start();
    expect(await look()).toEqual(new Set([markt]));
    const phone = await todaySetup({ starter: [], deviceId: "phone" });
    for (const e of storyText("t9", "Wij zien nu leeg weer.")) await phone.repo.append(e);
    await sync(kit, phone);
    expect(await look()).toEqual(new Set(refs));
  });
});

describe("a word that had nothing is looked at again", () => {
  const known = ["wij", "zien", "nu", "weer"].map((k) => stateSet(k, "known"));
  const leeg = ref.item("leeg", "recall");
  const start = async (events: AppEvent[] = [], o: Partial<LivePracticeDeps> = {}) => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        ...known,
        ...storyText("t1", "Wij zien nu markt weer."),
        ...dueItems(2, DAY0 - HOUR, ["leeg", "markt"]),
        ...events,
      ],
      practice: { ...bare(["leeg", "markt"]), ...o },
    });
    const look = async (r: ItemRef = leeg) => (await kit.practice.askableRefs([r])).size;
    return { kit, look };
  };

  it("when a text or the AI has a sentence", async () => {
    const a = await start();
    expect([await a.look(), await a.look()]).toEqual([0, 0]);
    for (const e of storyText("t2", "Wij zien nu leeg weer.")) await a.kit.repo.append(e);
    expect(await a.look()).toBe(1);
    const b = await start();
    expect([await b.look(), await b.look()]).toEqual([0, 0]);
    await b.kit.repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "leeg",
      provider: "p",
      model: "m",
      sentences: [{ text: "Wij zien leeg weer.", target: [9, 13] }],
    } as unknown as AppEvent);
    expect(await b.look()).toBe(1);
  });

  it("when another word is asked about, which has a sentence", async () => {
    const { look } = await start();
    expect([await look(), await look()]).toEqual([0, 0]);
    expect(await look(ref.item("markt", "recall"))).toBe(1);
  });

  it("when its card has a sentence, at each look", async () => {
    const vol = withoutEnglish(["vol"], 9, "Wij zien nu vol weer.");
    const { look } = await start([vol], bare(["leeg", "markt", "vol"]));
    expect([await look(ref.card(9)), await look(ref.card(9))]).toEqual([1, 1]);
  });

  it("when a lesson by choice got a sentence for it from the server", async () => {
    const sentences = async () => ({
      leeg: [{ text: "Wij zien leeg weer.", target: [9, 13], source: "tatoeba" }],
    });
    const { kit, look } = await start([], {
      data: { ...bare([]).data!, sentences } as unknown as PracticeData,
    });
    expect([await look(), await look()]).toEqual([0, 0]);
    expect(keysOf(await kit.services.startPractice({ keys: ["leeg"], size: 1 }))).toEqual(
      new Set(["leeg"]),
    );
    expect(await look()).toBe(1);
  });
});

describe("what a sync changes in a text", () => {
  const known = ["wij", "zien", "nu", "weer"].map((k) => stateSet(k, "known"));
  const pair = async (events: AppEvent[]) => {
    const o = { starter: [], events: [...usedApp(), ...known, ...events] };
    const kit = await todaySetup({ ...o, practice: bare(["markt"]) });
    const phone = await todaySetup({ starter: [], deviceId: "phone" });
    await sync(kit, phone);
    phone.clock.set(AT_9 + HOUR);
    kit.clock.set(AT_9 + HOUR);
    const look = () => kit.practice.askableKeys(["markt"], "t1");
    return { kit, phone, look };
  };

  it("a text that is deleted on the phone gives no sentence any more", async () => {
    const { kit, phone, look } = await pair([
      ...storyText("t1", "Wij zien nu markt weer."),
      ...dueItems(1, DAY0 - HOUR, ["markt"]),
    ]);
    expect(await look()).toEqual(new Set(["markt"]));
    await phone.repo.append({ type: "TextDeleted", textId: "t1" });
    await sync(kit, phone);
    expect(await look()).toEqual(new Set());
  });

  it("a new analysis of the same text counts", async () => {
    const [text, analysis] = storyText("t1", "Wij zien nu markten weer.") as [AppEvent, AppEvent];
    const { kit, phone, look } = await pair([
      text,
      analysis,
      ...dueItems(1, DAY0 - HOUR, ["markt"]),
    ]);
    expect(await look()).toEqual(new Set());
    const { tokens } = analysis as unknown as { tokens: { lemma: string }[] };
    await phone.repo.append({
      ...analysis,
      tokens: tokens.map((t) => (t.lemma === "markten" ? { ...t, lemma: "markt" } : t)),
    } as unknown as AppEvent);
    await sync(kit, phone);
    expect(await look()).toEqual(new Set(["markt"]));
  });
});

describe("a word that was heard today", () => {
  it("is asked in another way when it has one, and again by ear when it has not", async () => {
    const refs = ["markt", "huis"].map((k) => ref.item(k, "recall"));
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...dueItems(2, DAY0 - HOUR, ["markt", "huis"])],
      practice: { ...bare(["markt"]), canHear: async () => true },
    });
    const plan = planOf(refs);
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set(refs));
    for (let lesson = 0; lesson < 3; lesson++) {
      const asked = graded(await kit.practice.lessonFromRefs(refs, plan));
      expect(asked.map((e) => e.key).sort()).toEqual(["huis", "markt"]);
      expect(asked.find((e) => e.key === "markt")!.kind).toBe("dictation");
      if (lesson > 0) expect(asked.find((e) => e.key === "huis")!.kind).not.toBe("dictation");
      expect(await kit.practice.askableRefs(refs)).toEqual(new Set(refs));
    }
  });

  it("is not used up by a lesson that was left: the next one asks the others", async () => {
    const none = list("leeg", 3);
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...dueItems(3, DAY0 - DAY, none)],
      practice: { ...bare(none), canHear: async () => true },
    });
    const { plan } = (await kit.services.today())!;
    const refs = plan.steps.flatMap((s) => s.items);
    const first = graded(await kit.practice.lessonFromRefs(refs, plan));
    expect(first).toHaveLength(3);
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set(refs));
    await answer(kit, first[0]!);
    const rest = refs.filter((r) => r !== ref.item(first[0]!.key, "recall"));
    const next = await kit.practice.lessonFromRefs(rest, plan);
    expect(keysOf(next)).toEqual(new Set(first.slice(1).map((e) => e.key)));
    // The day has the answer. It waits for none of the others: without English they are no flashcards.
    expect((await kit.services.today())!.progress).toMatchObject({ total: 1, done: 1, left: 0 });
  });

  it("is not asked by ear again once the voice is gone", async () => {
    let voice = true;
    const refs = [ref.item("markt", "recall")];
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...dueItems(1, DAY0 - HOUR, ["markt"])],
      practice: { ...bare(["markt"]), canHear: async () => voice },
    });
    const plan = planOf(refs);
    expect(graded(await kit.practice.lessonFromRefs(refs, plan))).toHaveLength(1);
    voice = false;
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set());
    expect(graded(await kit.practice.lessonFromRefs(refs, plan))).toEqual([]);
  });
});

describe("words that cannot be asked do not hold up the ones after them", () => {
  // The 90 oldest have nothing to ask.
  const none = list("leeg", 90);
  const some = list("zin", 12);
  const events = [
    ...usedApp(),
    ...dueItems(90, DAY0 - 5 * DAY, none),
    ...dueItems(12, DAY0 - DAY, some),
  ];
  /** The others have a sentence, as a lesson in some skills needs one. */
  const data = {
    ...bare([]).data!,
    sentences: async (_l: string, lemmas: string[]) =>
      Object.fromEntries(
        lemmas
          .filter((l) => l.startsWith("zin"))
          .map((l) => [
            l,
            [{ text: `Wij zien ${l} hier.`, target: [9, 9 + l.length], source: "tatoeba" }],
          ]),
      ),
  } as unknown as PracticeData;
  const setup = () => todaySetup({ starter: [], events, practice: { ...bare(none), data } });

  it.each([
    ["with every switch on", {}],
    ["with one off", { skills: ["recognition", "recall", "form", "gender"] as Skill[] }],
  ])("the due words without a plan, %s", async (_name, opts) => {
    const kit = await setup();
    const lesson = await kit.services.startPractice({ dueOnly: true, size: 10, ...opts });
    expect([...keysOf(lesson)].every((k) => k.startsWith("zin"))).toBe(true);
    expect(keysOf(lesson).size).toBe(10);
  });

  it("the due words on a day with a plan: a full lesson, over as many words as it takes", async () => {
    // One of the first pool can be asked: the lesson goes on to the next ones for the rest.
    const kit = await todaySetup({
      starter: [],
      events,
      practice: bare(none.filter((k) => k !== "leeg3")),
    });
    await kit.repo.append({
      type: "TodayPlanned",
      lang: "nl",
      day: DAY0,
      dayEnd: DAY0 + DAY,
      plan: planOf([]),
    });
    const lesson = await kit.services.startPractice({ dueOnly: true, size: 10 });
    expect(keysOf(lesson).size).toBe(10);
    expect(keysOf(lesson)).toContain("leeg3");
  });

  it("named words", async () => {
    const kit = await setup();
    const lesson = await kit.services.startPractice({ keys: [...none, ...some], size: 10 });
    expect(keysOf(lesson).size).toBe(10);
  });

  it("an ordinary lesson", async () => {
    const words = [...none, ...some];
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        ...words.map((k) => stateSet(k, "learning")),
        // Missed, so they are the ones the lesson wants most.
        ...none.map((k) => answered(k, DAY0 - 3 * DAY, { correct: false, due: AT_9 + 5 * DAY })),
      ],
      practice: bare(none),
    });
    // As the screen asks when there is no Dutch voice.
    const skills = ALL_SKILLS.filter((k) => k !== "listening");
    const lesson = await kit.services.startPractice({ size: 10, skills, noVoice: true });
    expect(keysOf(lesson).size).toBe(10);
  });

  /** `none` were missed, so an ordinary lesson wants them most. */
  const wanted = (none: string[], some: string[]) => [
    ...usedApp(),
    ...[...none, ...some].map((k) => stateSet(k, "learning")),
    ...none.map((k) => answered(k, DAY0 - 3 * DAY, { correct: false, due: AT_9 + 5 * DAY })),
  ];

  it.each([30, 90])("an ordinary lesson after %i words that can only be heard", async (n) => {
    // Their only exercise is of Listening, which they have not due yet.
    const heard = list("leeg", n);
    const kit = await todaySetup({
      starter: [],
      events: wanted(heard, some),
      practice: { ...bare(heard), canHear: async () => true },
    });
    expect(graded(await kit.services.startPractice({ size: 10 }))).toHaveLength(10);
  });

  it("an ordinary lesson is as long as was asked, besides its pairs and new word cards", async () => {
    const few = list("leeg", 11);
    const kit = await todaySetup({
      starter: [],
      events: wanted(few, list("nieuw", 30)),
      practice: bare(few),
    });
    const skills = ALL_SKILLS.filter((k) => k !== "listening");
    const lesson = await kit.services.startPractice({ size: 10, skills, noVoice: true });
    expect(graded(lesson)).toHaveLength(10);
    expect(lesson.length).toBeGreaterThan(10);
  });

  it("a day with nothing but such words is finished", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [...usedApp(), ...dueItems(4, DAY0 - DAY, none.slice(0, 4))],
      practice: bare(none),
    });
    const plan = (await kit.services.today())!.plan;
    const refs = plan.steps.flatMap((s) => s.items);
    expect(refs).toHaveLength(4);
    expect(await kit.practice.askableRefs(refs)).toEqual(new Set());
    expect(await startAny(kit)).toBeNull();
    expect((await kit.services.today())!.progress).toMatchObject({ finished: true, left: 0 });
  });
});

describe("a server that takes every question and stays silent", () => {
  afterEach(() => vi.useRealTimers());
  const TIMEOUT = 120_000;
  const words = list("leeg", 400);
  /** The first look asks the dictionary, then the forms with the sentences, then the translator. */
  const FIRST = 15_000;
  const LIMIT = 5000;
  const skills = ALL_SKILLS.filter((k) => k !== "listening");
  const silent = <T>(late: T) => new Promise<T>((done) => setTimeout(() => done(late), TIMEOUT));
  const silentKit = (also: AppEvent[] = []) =>
    todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        ...words.map((k) => stateSet(k, "learning")),
        ...dueItems(words.length, DAY0 - DAY, words),
        ...also,
      ],
      practice: {
        ...bare(words),
        dictionary: () => silent({}),
        translate: () => silent(new Map()),
        data: {
          degraded: () => true,
          forms: () => silent({}),
          sentences: () => silent({}),
          similar: () => silent({}),
        },
      },
    });

  it.each([
    ["an ordinary lesson", {}, false],
    ["the due words", { dueOnly: true }, false],
    ["the due words on a day with a plan", { dueOnly: true }, true],
    [
      "the due words in some skills",
      { dueOnly: true, skills: ["recall", "form"] as Skill[] },
      false,
    ],
  ])("does not hold up %s with each further look for words", async (_name, opts, planned) => {
    const kit = await silentKit();
    if (planned)
      await kit.repo.append({
        type: "TodayPlanned",
        lang: "nl",
        day: DAY0,
        dayEnd: DAY0 + DAY,
        plan: planOf([]),
      });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const { ms, result } = await waited(() =>
      kit.services.startPractice({ size: 10, skills, noVoice: true, ...opts }),
    );
    expect(result).toEqual([]);
    expect(ms).toBeLessThanOrEqual(FIRST + LIMIT);
  });

  it("makes a lesson of the day, and one of named words, from what is on the device", async () => {
    const kit = await silentKit([
      cards(["kaas", "melk"].map((key, i) => ({ key, id: 10 + i, due: DAY0 - DAY }))),
    ]);
    const refs = [ref.card(10), ref.card(11)];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    for (const work of [
      () => kit.practice.lessonFromRefs(refs, planOf(refs)),
      () => kit.services.startPractice({ keys: ["kaas", "melk"], size: 2 }),
    ]) {
      const { ms, result } = await waited(work);
      expect(keysOf(result)).toEqual(new Set(["kaas", "melk"]));
      expect(ms).toBeLessThanOrEqual(FIRST + LIMIT);
    }
  });
});

describe("the reads for someone with thousands of words", () => {
  const counted = async (n: number, card: boolean) => {
    const words = list("woord", n);
    let reads = 0;
    const driver = (d: SqlDriver): SqlDriver =>
      new Proxy(d, {
        get(of, name) {
          const v = Reflect.get(of, name) as unknown;
          if (typeof v !== "function") return v;
          if (name === "exec") reads++;
          return (v as (...a: unknown[]) => unknown).bind(of);
        },
      });
    const kit = await todaySetup({
      starter: [],
      driver,
      events: [
        ...usedApp(),
        ...(card ? [cards(words.map((key, i) => ({ key, id: 10 + i })))] : []),
        ...dueItems(words.length, DAY0 - DAY, words),
        ...storyText("t1", "Wij zien nu woord1 weer."),
      ],
      practice: card
        ? { data: neverAsked(), canHear: async () => false }
        : { ...bare(words), data: neverAsked() },
    });
    const looks: number[] = [];
    for (let i = 0; i < 2; i++) {
      reads = 0;
      await kit.practice.askableKeys(words, "t1");
      looks.push(reads);
    }
    return looks;
  };

  it.each([
    ["with English on their cards", true, 9],
    ["without English, voice and sentence", false, 25],
  ])("are the same few for 40 and 4,000 words: %s", async (_name, card, most) => {
    for (const n of [40, 4000])
      expect(Math.max(...(await counted(n, card)))).toBeLessThanOrEqual(most);
  });
});
