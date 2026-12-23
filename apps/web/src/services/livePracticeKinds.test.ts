/** A lesson by choice of one kind of exercise, or of pairs (S9, S22). */
import { ServerUnreachableError } from "./errors.js";
import {
  type AnalyzedToken,
  type Exercise,
  type ExerciseKind,
  type Skill,
  UNGRADED,
  nextStudyDayStart,
} from "@app/core";
import { type AppEvent, contentHash } from "@app/db";
import type { PracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  MIN,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  dueCards,
  joinWords,
  refsOf,
  saved,
  todaySetup,
  topicAnswered,
  usedApp,
  waited,
} from "./todayTestKit.js";

afterEach(closeAll);

const NAMES = Array.from({ length: 200 }, (_, i) => `woord${i}`);
/** Words answered once, the first one longest ago, that come back in 5 days. */
const startedAs = (keys: readonly string[], due = DAY0 + 5 * DAY): AppEvent[] =>
  keys.map((key, i) => answered(key, DAY0 - 3 * DAY + i * MIN, { due }));
const started = (n: number, from = 0) => startedAs(NAMES.slice(from, from + n));
const state = (key: string, to: "known" | "learning" | "ignored"): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state: to,
});

interface Words {
  words?: AppEvent[];
  pos?: string;
  /** Words with an example sentence; default all. */
  hasSentence?: (word: string) => boolean;
  listening?: boolean;
  canHear?: boolean;
}

/** The practice services: nouns with an article, a meaning, a plural and a sentence each. */
const practiceOf = ({
  pos = "noun",
  hasSentence = () => true,
  listening = true,
  canHear = true,
}: Words): NonNullable<Kit["practice"]> => ({
  canListen: async () => listening,
  canHear: async () => canHear,
  dictionary: async (lemmas) =>
    Object.fromEntries(
      lemmas.map((l) => [
        l,
        [{ pos, glosses: [`${l}-en`], article: pos === "noun" ? "de" : null }],
      ]),
    ),
  data: {
    degraded: () => false,
    similar: async () => ({}),
    forms: async (_l: string, items: { lemma: string }[]) =>
      Object.fromEntries(items.map((i) => [i.lemma, { plural: `${i.lemma}en` }])),
    sentences: async (_l: string, lemmas: string[]) =>
      Object.fromEntries(
        lemmas.filter(hasSentence).map((l) => [
          l,
          [
            {
              text: `Wij zien ${l} vandaag niet.`,
              translation: `We do not see ${l} today.`,
              target: [9, 9 + l.length],
              source: "tatoeba",
            },
          ],
        ]),
      ),
  } as unknown as PracticeData,
});
const setup = (o: Words & Kit = {}) =>
  todaySetup({
    starter: [],
    ...o,
    practice: { ...practiceOf(o), ...o.practice },
    events: [...(o.words ?? []), ...(o.events ?? [])],
  });

/** Adds a read text. Each sentence ends in a full stop. */
async function addText(kit: TodayKit, textId: string, content: string) {
  await kit.repo.append({
    type: "TextImported",
    textId,
    title: textId,
    lang: "nl",
    source: { kind: "paste" },
    content,
  });
  let sent = 0;
  const tokens = [...content.matchAll(/[\p{L}\p{N}]+|\./gu)].map(
    ({ 0: text, index }, i): AnalyzedToken => ({
      i,
      text,
      lemma: text,
      alt_lemmas: [],
      pos: text === "." ? "PUNCT" : "NOUN",
      morph: "",
      dep: "",
      head: i,
      sent: text === "." ? sent++ : sent,
      start: index,
      end: index + text.length,
      is_word: text !== ".",
      is_propn: false,
      is_num: false,
      particle_of: null,
      zipf: 5,
    }),
  );
  await kit.repo.saveTextAnalysis({
    textId,
    contentHash: contentHash(content),
    tokens,
    analyzerVersion: "v1",
  });
}

const KINDS = ["gender", "scramble", "cloze-typed", "dictation", "say"] as const;
const lesson = (kit: TodayKit, kind: ExerciseKind, size = 10) =>
  kit.services.startPractice({ kinds: [kind], size });
const keysOf = (xs: readonly Exercise[]) => xs.map((e) => e.key);
const dutch = (xs: readonly Exercise[]) => xs.flatMap((e) => e.pairs!.map((p) => p.nl));

describe("a lesson of one kind", () => {
  it.each(KINDS)("only %s, as long as asked", async (kind) => {
    const ex = await lesson(await setup({ words: started(12) }), kind);
    expect(ex).toHaveLength(10);
    expect(new Set(ex.map((e) => e.kind))).toEqual(new Set([kind]));
    expect(new Set(keysOf(ex)).size).toBe(10);
  });

  it("de or het only with nouns, and [] without any", async () => {
    expect(await lesson(await setup({ words: started(12), pos: "verb" }), "gender")).toEqual([]);
  });

  it("asks nothing this device cannot do", async () => {
    const deaf = await setup({ words: started(12), canHear: false });
    expect(await lesson(deaf, "dictation")).toEqual([]);
    expect(await lesson(deaf, "listen-build")).toEqual([]);
    expect(await lesson(deaf, "gender")).toHaveLength(10);
    const { services } = await setup({ words: started(12) });
    // The screen found no voice.
    expect(await services.startPractice({ kinds: ["dictation"], noVoice: true })).toEqual([]);
    expect(await lesson(await setup({ words: started(12), listening: false }), "say")).toEqual([]);
  });

  it.each(["scramble", "cloze-typed", "say"] as const)(
    "%s: the next word takes the place of one without a usable sentence",
    async (kind) => {
      const even = (w: string) => Number(w.slice(5)) % 2 === 0;
      const kit = await setup({ words: started(150), hasSentence: even });
      const ex = await lesson(kit, kind, 20);
      expect(keysOf(ex)).toEqual(NAMES.filter(even).slice(0, 20));
      // The words with a sentence come last, long after the first words that were looked up.
      const late = await setup({
        words: started(150),
        hasSentence: (w) => Number(w.slice(5)) >= 138,
      });
      expect(keysOf(await lesson(late, kind, 20))).toEqual(NAMES.slice(138, 150));
      expect(
        await lesson(await setup({ words: started(9), hasSentence: () => false }), kind),
      ).toEqual([]);
    },
  );

  it("say is filled when the English has to be translated first", async () => {
    const base = practiceOf({});
    const kit = await setup({
      words: started(150),
      practice: {
        data: {
          ...base.data!,
          sentences: async (l, lemmas, o) =>
            Object.fromEntries(
              Object.entries(await base.data!.sentences(l, lemmas, o)).map(([k, xs]) => [
                k,
                xs.map(({ text, target, source }) => ({ text, target, source })),
              ]),
            ),
        },
        // Only the last words have English.
        translate: async (xs) =>
          new Map(xs.filter((x) => /woord14\d /.test(x)).map((x) => [x, `en ${x}`])),
      },
    });
    expect(keysOf(await lesson(kit, "say"))).toEqual(NAMES.slice(140, 150));
  });

  it.each(["say", "scramble"] as const)(
    "%s: a word met only in long sentences gets a short one from the server",
    async (kind) => {
      const kit = await setup({ words: started(3) });
      const long = (w: string, n: number) =>
        `Toen wij ${n} jaar daar woonden zagen wij elke dag ${w} bij de haven.`;
      const content = NAMES.slice(0, 3)
        .flatMap((w) => [long(w, 2), long(w, 3)])
        .join(" ");
      await addText(kit, "t1", content);
      expect((await lesson(kit, kind)).map((e) => e.answer)).toEqual(
        NAMES.slice(0, 3).map((w) => `Wij zien ${w} vandaag niet.`),
      );
    },
  );

  it("say: two short sentences without English, and the server has one with English", async () => {
    const kit = await setup({ words: started(1) });
    await addText(kit, "t1", "Daar staat woord0 al. Hier staat woord0 ook.");
    expect((await lesson(kit, "say")).map((e) => e.answer)).toEqual([
      "Wij zien woord0 vandaag niet.",
    ]);
  });

  it("scramble: a short sentence after three long ones is found without a server", async () => {
    const kit = await setup({ words: started(1), hasSentence: () => false });
    const long = [2, 3, 4].map(
      (n) => `Toen wij ${n} jaar daar woonden zagen wij elke dag woord0 bij de haven.`,
    );
    await addText(kit, "t1", [...long, "Daar staat nu woord0 weer."].join(" "));
    expect((await lesson(kit, "scramble")).map((e) => e.answer)).toEqual([
      "Daar staat nu woord0 weer.",
    ]);
  });

  describe("words with a sentence that fits come first", () => {
    /** Easy: "wij", "zien" and so on are known. Hard: a sentence with a word that is not. */
    const withHard = (hard: (w: string) => boolean, n: number) => {
      const base = practiceOf({});
      return setup({
        words: [...started(n), ...["wij", "zien", "vandaag", "niet"].map((k) => state(k, "known"))],
        practice: {
          data: {
            ...base.data!,
            sentences: async (l, lemmas, o) => {
              const all = await base.data!.sentences(l, lemmas, o);
              return Object.fromEntries(
                Object.entries(all).map(([k, xs]) => [
                  k,
                  xs.map((x) =>
                    hard(k) ? { ...x, text: x.text.replace("vandaag", "stroef") } : x,
                  ),
                ]),
              );
            },
          },
        },
      });
    };
    const even = (w: string) => Number(w.slice(5)) % 2 === 0;

    it.each(["scramble", "say"] as const)("%s: the others only fill the lesson", async (kind) => {
      const kit = await withHard(even, 12);
      expect(keysOf(await lesson(kit, kind, 8))).toEqual([
        ...["woord1", "woord3", "woord5", "woord7", "woord9", "woord11"],
        ...["woord0", "woord2"],
      ]);
    });

    it("a lesson of hard sentences only is as long as asked", async () => {
      expect(await lesson(await withHard(() => true, 12), "scramble")).toHaveLength(10);
    });

    it("the sentence shown last after a right answer steps back", async () => {
      const kit = await setup({ words: started(1), hasSentence: () => false });
      await addText(kit, "t1", "Daar staat nu woord0 weer. Hier komt nu woord0 weer.");
      const [first] = await lesson(kit, "scramble");
      await kit.services.answerExercise(
        { ...first!, prompt: { ...first!.prompt, sentence: first!.answer } },
        { exerciseId: first!.id, answer: first!.answer, hintsUsed: 0, ms: 3000 },
      );
      const [second] = await lesson(kit, "scramble");
      expect(second!.answer).not.toBe(first!.answer);
      const [third] = await lesson(kit, "scramble");
      expect(third!.answer).toBe(second!.answer);
    });

    it("the easier of two sentences is shown", async () => {
      const kit = await setup({
        words: [...started(1), ...["hier", "komt", "nu", "weer"].map((k) => state(k, "known"))],
        hasSentence: () => false,
      });
      await addText(kit, "t1", "Stroef piept nu woord0 weer. Hier komt nu woord0 weer.");
      expect((await lesson(kit, "scramble")).map((e) => e.answer)).toEqual([
        "Hier komt nu woord0 weer.",
      ]);
    });
  });

  it("has 10 exercises by default", async () => {
    const { services } = await setup({ words: started(30) });
    expect(await services.startPractice({ kinds: ["gender"] })).toHaveLength(10);
    expect(await services.startPractice({ kinds: ["pairs"] })).toHaveLength(2);
    expect(await services.startPractice({ kinds: [] })).toEqual([]);
  });
});

describe("which words, and in which order", () => {
  it("due words first, by date, then the ones answered longest ago", async () => {
    const at = DAY0 - 20 * DAY;
    const kit = await setup({
      words: [
        answered("nieuwst", at + 9 * DAY, { due: DAY0 + 9 * DAY }),
        answered("oudst", at, { due: DAY0 + 30 * DAY }),
        answered("vandaag", at + 2 * DAY, { due: DAY0 + 20 * 60 * MIN }),
        answered("telaat", at + 3 * DAY, { due: DAY0 - 5 * DAY }),
        cards([
          { key: "kaartlaat", id: 1, due: DAY0 - 9 * DAY, lastReview: at + 4 * DAY },
          { key: "kaartoud", id: 2, due: DAY0 + 9 * DAY, lastReview: at + DAY },
        ]),
      ],
    });
    expect(keysOf(await lesson(kit, "gender"))).toEqual([
      "kaartlaat",
      "telaat",
      "vandaag",
      "oudst",
      "kaartoud",
      "nieuwst",
    ]);
  });

  it("the old practice items of a word with a card are not read", async () => {
    const kit = await setup({
      words: [
        answered("huis", DAY0 - 9 * DAY, { due: DAY0 - 8 * DAY }),
        answered("boom", DAY0 - 5 * DAY, { due: DAY0 - DAY }),
        cards([{ key: "huis", id: 7, due: DAY0 + 9 * DAY, lastReview: DAY0 - 2 * DAY }]),
      ],
    });
    expect(keysOf(await lesson(kit, "gender"))).toEqual(["boom", "huis"]);
  });

  it("words answered today go to the back, so the next lesson has others", async () => {
    const kit = await setup({ words: [dueCards(12), ...startedAs(NAMES.slice(0, 8), DAY0 - DAY)] });
    const first = await lesson(kit, "gender");
    for (const e of first) await answer(kit, e);
    const second = await lesson(kit, "scramble");
    expect(keysOf(second).filter((k) => keysOf(first).includes(k))).toEqual([]);
  });

  it("an answer in a grammar topic does not send a word to the back", async () => {
    const kit = await setup({
      words: [
        ...started(2),
        { ...topicAnswered("inversion", AT_9 - MIN), key: "woord0" } as AppEvent,
      ],
    });
    expect(keysOf(await lesson(kit, "gender"))).toEqual(["woord0", "woord1"]);
  });

  it("leaves out ignored words with their meanings, and words never started", async () => {
    const kit = await setup({
      words: [
        ...startedAs(["huis", "weg", "bank~bench"]),
        state("weg", "ignored"),
        state("bank", "ignored"),
        saved(["bewaard"]),
        state("geleerd", "learning"),
        state("gekend", "known"),
        topicAnswered("inversion", DAY0 - DAY),
        cards([{ key: "stil", id: 9, due: DAY0 - DAY, suspended: true }]),
      ],
    });
    expect(keysOf(await lesson(kit, "gender"))).toEqual(["huis"]);
  });

  it("I know it does not start a word, and a started word stays in", async () => {
    const kit = await setup({ words: [...started(2), saved(["bewaard"])] });
    // The mark is made at the time of the device, not of the kit.
    vi.useFakeTimers({ toFake: ["Date"], now: kit.clock.now() });
    onTestFinished(() => void vi.useRealTimers());
    for (const key of ["woord0", "bewaard"])
      await kit.services.markKnown(await kit.services.inspectWord(key));
    // The mark gives the new card a schedule. That is no answer.
    expect((await kit.repo.nativeCardFacts("nl")).map((c) => c.key)).toContain("bewaard");
    expect(new Set(keysOf(await lesson(kit, "gender")))).toEqual(new Set(["woord0", "woord1"]));
  });

  describe("a word whose check of I know it still waits", () => {
    /** "huis" was practiced before the start day and marked known yesterday. */
    const events = (): AppEvent[] => [
      ...usedApp(DAY0 - 9 * DAY),
      { type: "SettingChanged", key: "start:nl", value: DAY0 - 3 * DAY },
      ...["huis", "boom", "kat"].map((k) => answered(k, DAY0 - 8 * DAY, { due: DAY0 - DAY })),
      ...["boom", "kat"].map((k) => state(k, "learning")),
      cards([
        { key: "vis", id: 7, due: DAY0 + 30 * DAY, lastReview: DAY0 - 8 * DAY },
        { key: "hond", id: 8, due: DAY0 + 30 * DAY, lastReview: DAY0 - 8 * DAY },
      ]),
    ];
    async function marked() {
      const kit = await setup({ words: events(), now: AT_9 - DAY });
      vi.useFakeTimers({ toFake: ["Date"], now: kit.clock.now() });
      onTestFinished(() => void vi.useRealTimers());
      for (const key of ["huis", "vis"])
        await kit.services.markKnown(await kit.services.inspectWord(key));
      kit.clock.set(AT_9);
      vi.setSystemTime(AT_9);
      return kit;
    }
    const checks = async (kit: TodayKit) => refsOf((await kit.services.today())!.plan, "k").sort();

    it("is in no lesson of a kind, so its check stays; pairs grade nothing and keep it", async () => {
      const kit = await marked();
      expect(await checks(kit)).toEqual(["huis", "vis"]);
      const asked = keysOf(await lesson(kit, "gender"));
      expect(asked).toEqual(expect.arrayContaining(["boom", "kat", "hond"]));
      expect(asked).not.toContain("huis");
      expect(asked).not.toContain("vis");
      expect(dutch(await lesson(kit, "pairs"))).toContain("de huis");
    });

    it.each([
      ["as it comes", {}],
      ["with skills chosen", { skills: ["recall", "gender"] as Skill[] }],
      ["of due words", { dueOnly: true }],
      ["of due words with skills chosen", { dueOnly: true, skills: ["recall"] as Skill[] }],
    ])("is in no ordinary lesson by choice, %s", async (_name, opts) => {
      for (const planned of [true, false]) {
        const kit = await marked();
        if (planned) await kit.services.today();
        const asked = (await kit.services.startPractice({ size: 20, ...opts })).filter(
          (e) => !UNGRADED.has(e.kind),
        );
        expect(asked.length).toBeGreaterThan(0);
        expect(keysOf(asked).filter((k) => ["huis", "vis"].includes(k))).toEqual([]);
        // The number on the screen leaves it out too.
        expect((await kit.services.practiceOverview()).due).toBe(2);
      }
    });

    it("is back after its check", async () => {
      const kit = await marked();
      const exercises = (await kit.services.startToday())!.exercises;
      const check = exercises.find((e) => e.knownCheck && e.key === "huis")!;
      await answer(kit, check);
      const asked = keysOf(await lesson(kit, "gender"));
      expect(asked).toContain("huis");
      expect(asked).not.toContain("vis");
    });

    it("named, it is asked as its check: a miss sets it back to Learning", async () => {
      const kit = await marked();
      await kit.services.today();
      const [ex] = (await kit.services.startPractice({ keys: ["huis"] })).filter(
        (e) => !UNGRADED.has(e.kind),
      );
      expect(ex).toMatchObject({ key: "huis", knownCheck: true });
      await answer(kit, ex!, false);
      expect((await kit.repo.wordsByKeys("nl", ["huis"]))[0]!.state).toBe("learning");
    });
  });

  it("a word and its meaning are one word, and the one due first is asked", async () => {
    const kit = await setup({
      words: [
        ...startedAs(["bank", "huis"]),
        answered("bank~bench", DAY0 - DAY, { due: DAY0 }),
        ...started(60),
        // Far behind, so it is looked up later.
        answered("huis~home", DAY0 - DAY, { due: DAY0 + 9 * DAY }),
      ],
    });
    const all = keysOf(await lesson(kit, "gender", 100));
    expect(all[0]).toBe("bank~bench");
    expect(all.filter((k) => /^(bank|huis)/.test(k))).toEqual(["bank~bench", "huis"]);
    expect(all).toHaveLength(62);
  });

  it("a word that was merged is asked once, by the name it has now", async () => {
    const card = (key: string, id: number) => ({
      key,
      id,
      due: DAY0 + DAY,
      lastReview: DAY0 - DAY,
    });
    const kit = await setup({
      words: [cards([card("huis", 1), card("huisje", 2)]), ...startedAs(["huis", "huisje"])],
    });
    await joinWords(kit.repo, "huis", "huisje");
    kit.practice.invalidate();
    const moved = await kit.repo.nativeWordsNow("nl");
    expect(moved.size).toBe(1);
    expect(keysOf(await lesson(kit, "gender"))).toEqual([...moved.values()]);
  });

  it("with words in Anki the ones begun there are in it", async () => {
    const entry = (key: string, to: "learning" | "unknown") => ({
      key,
      state: to,
      pKnown: 0.4,
      noteIds: [1],
      decks: ["Deck"],
      gloss: key,
    });
    const kit = await setup({
      profile: { mode: "connected" },
      words: [
        {
          type: "AnkiSnapshotImported",
          lang: "nl",
          sources: ["Deck"],
          entries: [entry("fiets", "learning"), entry("later", "unknown")],
        },
        ...startedAs(["huis"]),
      ],
    });
    expect(keysOf(await lesson(kit, "gender")).sort()).toEqual(["fiets", "huis"]);
  });
});

describe("pairs", () => {
  it("two cards of five other words, and no grade", async () => {
    const kit = await setup({ words: started(12) });
    const ex = await lesson(kit, "pairs");
    expect(ex.map((e) => [e.kind, e.pairs!.length])).toEqual([
      ["pairs", 5],
      ["pairs", 5],
    ]);
    expect(new Set(dutch(ex)).size).toBe(10);
    expect(dutch(ex)[0]).toMatch(/^de woord/);
    expect(
      (await kit.repo.events()).filter((e) => e.event.type === "ExerciseAnswered"),
    ).toHaveLength(12);
  });

  it("one card with fewer than ten words, none under five", async () => {
    expect(await lesson(await setup({ words: started(9) }), "pairs")).toHaveLength(1);
    expect(await lesson(await setup({ words: started(4) }), "pairs")).toEqual([]);
  });

  it("words without English give their place to later ones", async () => {
    const base = practiceOf({});
    const kit = await setup({
      words: started(120),
      practice: {
        dictionary: async (lemmas) =>
          base.dictionary!(lemmas.filter((l) => Number(l.slice(5)) >= 100)),
      },
    });
    expect(dutch(await lesson(kit, "pairs", 20))).toHaveLength(20);
  });

  it("a word and its meaning are one word of the lesson", async () => {
    const kit = await setup({ words: [...started(9), ...startedAs(["bank", "bank~bench"])] });
    const pairs = dutch(await lesson(kit, "pairs"));
    expect(pairs).toHaveLength(10);
    expect(new Set(pairs).size).toBe(10);
  });
});

describe("what an answer changes", () => {
  it.each(KINDS)("%s sets the day a word without a card comes back", async (kind) => {
    const kit = await setup({ words: started(3) });
    const [ex] = await lesson(kit, kind, 5);
    await answer(kit, ex!);
    const item = (await kit.repo.practiceItems("nl")).find(
      (i) => i.key === ex!.key && i.skill === ex!.skill,
    )!;
    expect(item.due).toBeGreaterThanOrEqual(nextStudyDayStart(kit.clock.now()));
  });

  it.each([true, false])("a word with a card keeps the card's date (right: %s)", async (right) => {
    const kit = await setup({
      words: [
        ...usedApp(),
        cards([
          { key: "huis", id: 7, due: DAY0 + 9 * DAY, lastReview: DAY0 - DAY },
          { key: "boom", id: 8, due: DAY0 - DAY },
        ]),
      ],
    });
    const before = (await kit.repo.nativeCollection("nl", [])).cards;
    const ex = await lesson(kit, "scramble", 5);
    expect(keysOf(ex)).toEqual(expect.arrayContaining(["huis", "boom"]));
    for (const e of ex) {
      await answer(kit, e, right);
      const again = right ? null : await kit.services.comeBack!(e);
      if (again) await answer(kit, again);
    }
    expect((await kit.repo.nativeCollection("nl", [])).cards).toEqual(before);
  });

  it("the day's plan stays as it is", async () => {
    const kit = await setup({ events: [...usedApp(), dueCards(12)] });
    const before = (await kit.services.today())!;
    await lesson(kit, "pairs");
    const ex = await lesson(kit, "gender");
    expect(ex.every((e) => !e.planRefs && e.cardId === undefined && !e.startsCard)).toBe(true);
    for (const e of ex) await answer(kit, e);
    const after = (await kit.services.today())!;
    expect(after.plan).toEqual(before.plan);
    expect(after.progress).toEqual(before.progress);
  });

  it("a missed one comes back as the same exercise, and moves no date", async () => {
    const kit = await setup({ words: started(3) });
    // An ordinary lesson before it has the same words.
    await kit.services.startPractice({ size: 5 });
    const [ex] = await lesson(kit, "gender", 5);
    await answer(kit, ex!, false);
    const item = async () =>
      (await kit.repo.practiceItems("nl")).find((i) => i.key === ex!.key && i.skill === "gender");
    const before = await item();
    const again = await kit.services.comeBack!(ex!);
    expect(again).toEqual({ ...ex!, id: `${ex!.id}-again`, repeat: true });
    kit.clock.set(AT_9 + MIN);
    await answer(kit, again!);
    expect(await item()).toEqual(before);
    expect(await kit.services.anotherExample!(ex!)).toBeNull();
  });

  it("another example is not made from an ordinary lesson before it", async () => {
    const kit = await setup({
      words: [...started(3), ...["wij", "zien", "niet", "weer"].map((k) => state(k, "known"))],
    });
    await addText(kit, "t1", "Wij zien nu woord0 weer. Wij zien daar woord0 weer.");
    await kit.services.startPractice({ size: 5, keys: ["woord0"] });
    const ex = (await lesson(kit, "cloze-typed", 5)).find((e) => e.key === "woord0")!;
    // The same exercise under an id that no lesson gave: there is another sentence for it.
    expect(await kit.services.anotherExample!({ ...ex, id: "other" })).not.toBeNull();
    expect(await kit.services.anotherExample!(ex)).toBeNull();
  });

  it("I said it right puts a right answer in the place of the miss", async () => {
    const events = () => [...started(3), cards([{ key: "huis", id: 7, due: DAY0 - DAY }])];
    const read = async (kit: TodayKit) => ({
      items: await kit.repo.practiceItems("nl"),
      answers: await kit.repo.practiceAnswers("nl"),
      cards: (await kit.repo.nativeCollection("nl", [])).cards,
    });
    const missed = await setup({ words: events() });
    const right = await setup({ words: events() });
    for (const e of await lesson(missed, "say")) {
      await answer(missed, e, false);
      const said = { exerciseId: e.id, answer: e.answer, hintsUsed: 0, ms: 3000, saidRight: true };
      expect(
        await missed.services.answerExercise(e, { ...said, saidRight: true as const }),
      ).toMatchObject({ correct: true });
    }
    for (const e of await lesson(right, "say")) await answer(right, e);
    expect(await read(missed)).toEqual(await read(right));
  });
});

describe("a language server that does not answer", () => {
  afterEach(() => void vi.useRealTimers());
  /** When the client gives a request up (NlpClient), and what a lesson waits for all of them. */
  const GIVEN_UP = 120_000;
  const LIMIT = 5000;
  /** Every request of the lesson is counted and is given up after two minutes. */
  async function hanging(o: Words & Kit, here = true) {
    const base = practiceOf(o);
    const asked = { dictionary: 0, forms: 0, sentences: 0, translate: 0, similar: 0 };
    const none = async (of: keyof typeof asked) => {
      asked[of]++;
      await new Promise((done) => setTimeout(done, GIVEN_UP));
      return {};
    };
    const kit = await setup({
      ...o,
      practice: {
        dictionary: () => none("dictionary"),
        // What the pack on the device has.
        ...(here
          ? {
              dictionaryHere: async (lemmas: string[]) => ({
                found: await base.dictionary!(lemmas),
                pack: true,
              }),
            }
          : {}),
        translate: async () => {
          await none("translate");
          return new Map();
        },
        data: {
          degraded: () => true,
          forms: () => none("forms"),
          sentences: () => none("sentences"),
          similar: () => none("similar"),
        },
        ...o.practice,
      },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    return { kit, asked };
  }

  it.each(["gender", "dictation", "pairs"] as const)(
    "%s opens within one limit from what is on the device",
    async (kind) => {
      const { kit } = await hanging({ words: started(12) });
      const { ms, result } = await waited(() => lesson(kit, kind));
      expect(ms).toBeLessThanOrEqual(LIMIT);
      expect(result).toHaveLength(kind === "pairs" ? 2 : 10);
    },
  );

  it.each(["scramble", "say", "gender"] as const)(
    "%s waits once for 200 words that cannot be asked, not once a batch",
    async (kind) => {
      const { kit } = await hanging({ words: started(200), pos: "verb" });
      const { ms, result } = await waited(() => lesson(kit, kind).catch((e: unknown) => e));
      expect(ms).toBeLessThanOrEqual(LIMIT);
      // Only the server knows whether they can be asked, and it did not answer.
      expect(result).toBeInstanceOf(ServerUnreachableError);
      expect(vi.getTimerCount()).toBeLessThanOrEqual(4);
    },
  );

  it("no dictionary at all: it opens too", async () => {
    const { kit } = await hanging({ words: started(12) }, false);
    const { ms, result } = await waited(() => lesson(kit, "dictation"));
    expect(ms).toBeLessThanOrEqual(LIMIT);
    expect(result).toHaveLength(10);
  });

  it("de or het asks for no sentences, forms or translations", async () => {
    const base = practiceOf({});
    const { kit, asked } = await hanging({
      words: started(12),
      practice: { dictionary: base.dictionary! },
    });
    expect(await lesson(kit, "gender")).toHaveLength(10);
    expect(asked).toEqual({ dictionary: 0, forms: 0, sentences: 0, translate: 0, similar: 0 });
  });
});
