/** The lessons of the day's plan: what is asked, what an answer does, and what never blocks the day. */
import {
  ALL_SKILLS,
  type DayPlan,
  type Exercise,
  type ExerciseKind,
  type ItemRef,
  type Skill,
  SKILL_OF,
  STEP_OF,
  UNGRADED,
  nextStudyDayStart,
  ref,
  stageOf,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { grammarTopic } from "@app/content";
import type { PracticeData } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { countLine, lessonsLine, nextLine } from "../todayText.js";
import { ServerUnreachableError } from "./errors.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  MIN,
  type Kit,
  type TodayKit,
  answer,
  answered,
  bare as bareKit,
  closeAll,
  cards,
  dueCards,
  dueItems,
  itemsOf,
  memoryStorage,
  saved,
  starterList,
  sync,
  todaySetup as setup,
  topicAnswered,
  usedApp,
  waited,
  playCards,
  reviewed,
  slowCards,
  startAny,
} from "./todayTestKit.js";
import type { TodayOptions } from "./todayTypes.js";

afterEach(closeAll);

type Answered = Extract<AppEvent, { type: "ExerciseAnswered" }>;
const look = async (kit: TodayKit) => (await kit.services.today())!;
const start = async (kit: TodayKit) => (await startAny(kit))!;
const graded = (xs: readonly Exercise[]) => xs.filter((e) => !UNGRADED.has(e.kind));
const refKey = (r: ItemRef) => r.slice(2).split("\u0000")[0]!;
const HEARD = new Set<ExerciseKind>(["dictation", "listen-build"]);
const word = (key: string, state: "known" | "learning"): AppEvent => ({
  type: "WordStateSet",
  lang: "nl",
  key,
  state,
});
/** The other words of the kit's sentences, so that a sentence can be built. */
const KNOWN_WORDS = ["wij", "zien", "niet"].map((k) => word(k, "known"));
/** Other words of the learner, for the wrong choices. */
const OTHERS = ["aap", "beer", "draak", "ezel"].map((k) => word(k, "learning"));
const startDay = (value: number): AppEvent => ({ type: "SettingChanged", key: "start:nl", value });
/** Right on two study days in the skill of the item, so that Build is open. */
const buildOpen = (key: string): AppEvent[] =>
  [9, 7].map((days) =>
    answered(key, DAY0 - days * DAY, {
      skill: "recognition",
      kind: "meaning-choice",
      due: DAY0,
    }),
  );
const steps = (...lists: { items: ItemRef[]; topic?: string }[]): DayPlan => ({
  day: DAY0,
  dayEnd: DAY0 + DAY,
  stop: "A1",
  minutes: 20,
  pace: 30,
  cardPace: 9,
  lessonSize: 10,
  steps: lists.map((s) => ({ kind: s.topic ? "grammar" : "words", ...s })),
  spread: 0,
  grammarSaved: 0,
});
const planned = (plan: DayPlan): AppEvent => ({
  type: "TodayPlanned",
  lang: "nl",
  day: plan.day,
  dayEnd: plan.dayEnd,
  plan,
});
const gRefs = (topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => ref.grammar(topic, i));
/** A kit whose plan of today is `plan`. */
const withPlan = async (plan: DayPlan, o: Kit = {}) => {
  const kit = await setup({ starter: [], ...o });
  await kit.repo.append(planned(plan));
  return kit;
};
/** The card item of a word with one card. */
const cardRef = async (kit: TodayKit, key: string) =>
  ref.card((await kit.repo.nativeKeyCards("nl", [key], DAY0))[0]!.card.id);
const item = async (kit: TodayKit, key: string) =>
  (await kit.repo.practiceItems("nl")).filter((i) => i.key === key);

describe("an answer in a lesson of the plan", () => {
  it("is due tomorrow at the earliest, right or wrong, also by choice", async () => {
    const learned = ["item0", "item1", "item2", "item3"].map((k) => word(k, "learning"));
    const kit = await setup({ starter: [], events: [...learned, ...dueItems(4, DAY0)] });
    const [a, b] = graded((await start(kit)).exercises);
    await answer(kit, a!, false);
    await answer(kit, b!, true);
    const chosen = graded(await kit.services.startPractice({ size: 4 })).find(
      (e) => ![a!.key, b!.key].includes(e.key),
    )!;
    await answer(kit, chosen, false);
    const tomorrow = nextStudyDayStart(AT_9);
    expect((await item(kit, a!.key)).map((i) => i.due)).toEqual([tomorrow]);
    for (const e of [b!, chosen])
      for (const i of await item(kit, e.key))
        if (i.lastReview === AT_9) expect(i.due).toBeGreaterThanOrEqual(tomorrow);
  });

  it("does an item that is due at 15:00, planned at 9:00 and answered at 9:05", async () => {
    const kit = await setup({
      starter: [],
      events: [...OTHERS, ...dueItems(1, DAY0 + 11 * HOUR, ["kat"])],
    });
    expect(itemsOf((await look(kit)).plan)).toEqual([ref.item("kat", "recall")]);
    kit.clock.set(AT_9 + 5 * MIN);
    const [ex] = graded((await start(kit)).exercises);
    expect(ex).toMatchObject({ key: "kat", skill: "recall" });
    await answer(kit, ex!);
    expect((await look(kit)).progress).toMatchObject({ done: 1, finished: true });
  });

  it("does only its own item: the second go of one skill leaves the other one open", async () => {
    const refs = [ref.item("kat", "recall"), ref.item("kat", "recognition")];
    const kit = await withPlan(steps({ items: refs }), {
      events: [
        startDay(DAY0),
        ...OTHERS,
        ...KNOWN_WORDS,
        answered("kat", DAY0 - 2 * DAY, { due: DAY0 }),
        answered("kat", DAY0 - 2 * DAY + 1, {
          skill: "recognition",
          kind: "meaning-choice",
          due: DAY0,
        }),
      ],
    });
    const ex = graded((await start(kit)).exercises).find((e) => e.skill === "recall")!;
    await answer(kit, ex, false);
    const missed = await item(kit, "kat");
    const back = (await kit.services.comeBack(ex))!;
    expect(back.kind).not.toBe(ex.kind);
    kit.clock.set(AT_9 + MIN);
    await answer(kit, back);
    expect((await look(kit)).progress.done).toBe(1);
    expect((await start(kit)).lesson.refs).toEqual([refs[1]]);
    // The second go makes no schedule and moves none: the first answer said when it comes back.
    expect(await item(kit, "kat")).toEqual(missed);
  });

  it("does the same item once on two devices", async () => {
    const events = [...OTHERS, ...dueItems(3, DAY0)];
    const a = await setup({ deviceId: "a", starter: [], events });
    const b = await setup({ deviceId: "b", starter: [] });
    await look(a);
    await sync(a, b);
    for (const kit of [a, b]) await answer(kit, graded((await start(kit)).exercises)[0]!);
    await sync(a, b);
    for (const kit of [a, b]) {
      const { progress } = await look(kit);
      const keys = (await kit.repo.answersBetween("nl", DAY0, DAY0 + DAY)).map((x) => x.key);
      expect(keys).toHaveLength(2);
      expect(progress.done).toBe(new Set(keys).size);
    }
  });

  it("a lesson left halfway goes on with what is left, also after the app starts again", async () => {
    const events = dueItems(8, DAY0);
    const kit = await setup({ starter: [], events });
    const first = await start(kit);
    const done = graded(first.exercises).slice(0, 3);
    for (const e of done) await answer(kit, e);
    kit.practice.invalidate();
    const again = await start(kit);
    expect(again.lesson).toMatchObject({ index: 1, planned: 8 });
    const keys = graded(again.exercises).map((e) => e.key);
    expect(keys).toHaveLength(5);
    expect(keys.filter((k) => done.some((e) => e.key === k))).toEqual([]);
  });

  it("a blank filled in while reading does not do a new word or a check", async () => {
    const plan = steps({ items: [ref.newWord("w1"), ref.known("aap")] });
    const events = [...OTHERS, word("aap", "known")];
    const kit = await withPlan(plan, { starter: starterList(1, 30), events });
    for (const key of ["w1", "aap"])
      await kit.repo.append({
        type: "ClozeAnswered",
        lang: "nl",
        key,
        correct: true,
        hinted: false,
        at: AT_9,
      });
    expect((await look(kit)).progress.done).toBe(0);
  });
});

describe("new words", () => {
  it("have a meet card and one exercise, which are one item", async () => {
    const kit = await setup({ starter: starterList(1, 30) });
    const { plan } = await look(kit);
    const ex = await kit.practice.lessonFromRefs([ref.newWord("w1")], plan);
    expect(ex.map((e) => e.kind === "meet")).toEqual([true, false]);
    expect(ex[1]).toMatchObject({ key: "w1", askedRung: 1 });
    await answer(kit, ex[1]!);
    expect((await look(kit)).progress.done).toBe(1);
  });

  it("a saved word is met too, before its first answer only", async () => {
    const kit = await setup({ starter: starterList(1, 30), events: [saved(["huis"])] });
    const { plan } = await look(kit);
    const lesson = () => kit.practice.lessonFromRefs([ref.newWord("huis")], plan);
    expect((await lesson()).map((e) => e.kind === "meet")).toEqual([true, false]);
    await kit.repo.append(answered("huis", AT_9 - 2 * DAY));
    expect((await lesson()).map((e) => e.kind === "meet")).toEqual([false]);
  });

  it("the whole first day is asked, and its words come back the next day once each", async () => {
    const kit = await setup({ starter: starterList(1, 30) });
    const { exercises } = await start(kit);
    expect(graded(exercises)).toHaveLength(10);
    for (const [i, e] of graded(exercises).entries()) {
      const { correct } = await answer(kit, e, i % 3 !== 0);
      if (!correct) await answer(kit, (await kit.services.comeBack(e))!);
    }
    expect((await look(kit)).progress).toMatchObject({ done: 10, finished: true });
    expect(await kit.repo.practiceItems("nl")).toHaveLength(10);
    kit.clock.set(AT_9 + DAY);
    const next = itemsOf((await look(kit)).plan);
    const missed = graded(exercises).filter((_, i) => i % 3 === 0);
    // The first answer started the word's card, which is its one schedule.
    expect(next).toEqual(
      expect.arrayContaining(await Promise.all(missed.map((e) => cardRef(kit, e.key)))),
    );
    expect(next.filter((r) => r.startsWith("x:"))).toEqual([]);
  });

  describe("from below the stop", () => {
    const a2 = (sentences = true): Kit => ({
      starter: starterList(1, 30),
      profile: { starterFrom: 3 },
      events: [startDay(DAY0 - 9 * DAY), ...usedApp(), ...KNOWN_WORDS],
      ...(sentences
        ? {}
        : {
            practice: {
              data: {
                degraded: () => false,
                forms: async () => ({}),
                similar: async () => ({}),
                sentences: async () => ({}),
              },
            },
          }),
    });
    const asked = async (kit: TodayKit, key: string) =>
      graded((await start(kit)).exercises).find((e) => e.key === key)!;

    it("are asked at Build from the first exercise, and the next day too, also by choice", async () => {
      const kit = await setup(a2());
      expect((await look(kit)).plan.stop).toBe("A2");
      const ex = await asked(kit, "w1");
      expect([ex.askedRung, STEP_OF[ex.kind] >= 3]).toEqual([2, true]);
      await answer(kit, ex, false);
      kit.clock.set(AT_9 + DAY);
      // Before the day's first lesson, which fixes the day's practice items.
      await kit.repo.append(
        answered("w2", DAY0 - DAY, { skill: "form", kind: "scramble", due: DAY0 }),
      );
      expect(itemsOf((await look(kit)).plan)).toContain(await cardRef(kit, "w1"));
      expect((await asked(kit, "w1")).askedRung).toBe(2);
      // w1's card has started, so it is not among the due exercises by choice (S9). w2, whose card
      // has not started, still is.
      const chosen = graded(await kit.services.startPractice({ dueOnly: true }));
      expect(chosen.map((e) => [e.key, e.askedRung])).toEqual([["w2", 2]]);
    });

    it("fall to Understand when no Build kind fits", async () => {
      expect((await asked(await setup(a2(false)), "w1")).askedRung).toBe(1);
    });

    it("a word begun at Understand stays there until it passed it", async () => {
      const o = a2();
      const begun = answered("w1", DAY0 - DAY, {
        skill: "recognition",
        kind: "meaning-choice",
        due: DAY0,
      });
      const kit = await setup({ ...o, events: [...o.events!, begun] });
      expect((await asked(kit, "w1")).askedRung).toBe(1);
    });
  });
});

describe("a word marked known", () => {
  it("is checked once, first in the lesson, with its note", async () => {
    const refs = [ref.known("gesprek"), ref.item("item0", "recall"), ref.newWord("w1")];
    const kit = await withPlan(steps({ items: refs }), {
      starter: starterList(1, 30),
      events: [...dueItems(1, DAY0), word("gesprek", "known")],
    });
    const { exercises } = await start(kit);
    expect(exercises[0]).toMatchObject({ key: "gesprek", knownCheck: true });
    expect(graded(exercises)).toHaveLength(3);
    await answer(kit, exercises[0]!);
    expect((await start(kit)).lesson.refs).toEqual(refs.slice(1));
  });
});

describe("the rules of a plan lesson", () => {
  it("14 items give 14 exercises, checks included", async () => {
    const items = [
      ...Array.from({ length: 11 }, (_, i) => ref.item(`item${i}`, "recall")),
      ...["aap", "beer", "draak"].map(ref.known),
    ];
    const kit = await withPlan(steps({ items }), {
      events: [...dueItems(11, DAY0), ...["aap", "beer", "draak"].map((k) => word(k, "known"))],
    });
    expect(graded((await start(kit)).exercises)).toHaveLength(14);
  });

  it("never asks for your own sentence, where a lesson by choice does", async () => {
    const events = [
      ...OTHERS,
      word("kat", "learning"),
      // Right often, so that using the word is the exercise at its level.
      ...Array.from({ length: 40 }, (_, i) =>
        answered("kat", DAY0 - (42 - i) * DAY, { due: DAY0, kind: i % 2 ? "write" : "use" }),
      ),
    ];
    const kit = await withPlan(steps({ items: [ref.item("kat", "recall")] }), {
      events,
      practice: {
        aiUse: { ready: () => true, check: async () => ({ verdict: "right" }) as never },
      },
    });
    const kinds = async (get: () => Promise<Exercise[]>) => {
      const out = new Set<ExerciseKind>();
      for (let i = 0; i < 12; i++) {
        kit.clock.set(AT_9 + i * MIN);
        for (const e of await get()) if (e.key === "kat") out.add(e.kind);
      }
      return out;
    };
    expect(await kinds(async () => (await start(kit)).exercises)).not.toContain("use");
    expect(await kinds(() => kit.services.startPractice({ keys: ["kat"] }))).toContain("use");
  });

  it("leaves out the kinds of the word's last day", async () => {
    const kinds = new Set<ExerciseKind>();
    for (let i = 0; i < 6; i++) {
      const kit = await setup({
        now: AT_9 + i * MIN,
        starter: [],
        events: [
          startDay(DAY0 - 30 * DAY),
          ...OTHERS,
          ...KNOWN_WORDS,
          ...buildOpen("kat"),
          answered("kat", DAY0 - 2 * DAY, { skill: "recognition", kind: "scramble", due: DAY0 }),
        ],
      });
      const { exercises } = await start(kit);
      kinds.add(exercises.find((e) => e.key === "kat")!.kind);
    }
    expect(kinds.has("scramble")).toBe(false);
    expect([...kinds].every((k) => STEP_OF[k] === 3 || STEP_OF[k] === 4)).toBe(true);
  });

  it("a second go and another example keep the word's sentence", async () => {
    const met = saved(["kat"]) as Extract<AppEvent, { type: "NativeNotesAdded" }>;
    met.notes[0]!.sentence = "Daar loopt de kat.";
    const kit = await withPlan(steps({ items: [ref.newWord("kat")] }), {
      starter: starterList(1, 30),
      events: [met],
    });
    const [ex] = graded((await start(kit)).exercises);
    await answer(kit, ex!, false);
    const goes = [ex!, (await kit.services.comeBack(ex!))!];
    const choice = goes.find((e) => e.kind === "meaning-choice");
    expect(choice?.prompt.sentence ?? choice?.metIn?.text).toBeDefined();
    expect(choice?.metIn).toBeUndefined();
  });
});

describe("what the device cannot do", () => {
  /** Words for sentences, at Build and Write, where the voice is asked for most. */
  const events = [
    startDay(DAY0 - 30 * DAY),
    ...OTHERS,
    ...KNOWN_WORDS,
    ...["a1", "a2", "a3", "a4", "a5", "a6"].flatMap((key, i) => [
      cards([{ key, id: 100 + i, due: DAY0 - DAY, lastReview: DAY0 - 12 * DAY }]),
      ...[9, 7].map((ago) => reviewed(100 + i, DAY0 - ago * DAY)),
      ...(i % 2
        ? [5, 3].map((d) => answered(key, DAY0 - d * DAY, { due: DAY0, kind: "scramble" }))
        : []),
    ]),
  ];
  /** Plays the day; exercises for which `skip` is true go by without an answer. */
  async function play(kit: TodayKit, skip: (e: Exercise) => boolean = () => false) {
    const kinds: ExerciseKind[] = [];
    let lessons = 0;
    await look(kit);
    while ((await playCards(kit)).length > 0);
    for (let next = await kit.services.startToday(); next; next = await kit.services.startToday()) {
      expect(++lessons).toBeLessThan(12);
      for (const e of graded(next.exercises)) {
        kinds.push(e.kind);
        if (!skip(e)) await answer(kit, e);
      }
    }
    expect((await look(kit)).progress.finished).toBe(true);
    return kinds;
  }

  it("a device with a voice asks to listen", async () => {
    const kinds = await play(await setup({ starter: [], events }));
    expect(kinds.some((k) => HEARD.has(k))).toBe(true);
  });

  it("without a voice nothing is asked to be heard, and the day can be finished", async () => {
    const kit = await setup({ starter: [], events, practice: { canHear: async () => false } });
    const kinds = await play(kit);
    expect(kinds.filter((k) => HEARD.has(k))).toEqual([]);
    const lesson = (await look(kit)).parts.find((p) => p.kind === "lesson")!;
    expect(kinds).toHaveLength(lesson.total);
  });

  it("a voice that fails halfway does not keep the day from Done", async () => {
    const kit = await setup({ starter: [], events });
    const kinds = await play(kit, (e) => HEARD.has(e.kind));
    expect(kinds.some((k) => HEARD.has(k))).toBe(true);
  });

  it("speaking that was skipped is asked in another way", async () => {
    // The last sentence was built by tapping, so without a voice only speaking is new at Build.
    const built = answered("a1", DAY0 - 2 * DAY, {
      skill: "recognition",
      kind: "scramble",
      due: DAY0,
    });
    const kit = await setup({
      starter: [],
      events: [...events, built],
      practice: { canListen: async () => true, canHear: async () => false },
    });
    const kinds = await play(kit, (e) => e.kind === "say");
    expect(kinds).toContain("say");
  });
});

describe("kinds of exercise that are switched off", () => {
  const nouns: NonNullable<Kit["practice"]> = {
    dictionary: async (lemmas) =>
      Object.fromEntries(
        lemmas.map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: "de" }]]),
      ),
  };
  const events = [...usedApp(), ...KNOWN_WORDS, dueCards(12), ...dueItems(8, DAY0 - DAY)];
  const skillsOf = (xs: readonly Exercise[]) => new Set(xs.map((e) => SKILL_OF[e.kind]));

  it("a day with four of five switches off can still be finished", async () => {
    const kit = await setup({ events, practice: nouns });
    const off: Skill[] = ["recall", "form", "gender", "listening"];
    let asked = 0;
    for (let l = await startAny(kit, { off }); l;) {
      for (const e of graded(l.exercises)) {
        if (!e.knownCheck) expect(skillsOf([e])).toEqual(new Set(["recognition"]));
        await answer(kit, e, ++asked % 3 !== 0);
      }
      l = await startAny(kit, { off });
    }
    expect(asked).toBeGreaterThan(19);
    expect((await look(kit)).progress).toMatchObject({ finished: true, left: 0 });
  });

  it("a word keeps an exercise when every kind it has is off", async () => {
    const kit = await setup({ events, practice: nouns });
    const l = (await startAny(kit, { off: [...ALL_SKILLS] }))!;
    expect(graded(l.exercises)).toHaveLength(l.lesson.refs.length);
  });

  it("without a voice nothing is heard, also when the screen alone knows it", async () => {
    const heard = async (opts: TodayOptions) => {
      const kit = await setup({ events, practice: { ...nouns, canHear: async () => true } });
      const { exercises } = (await startAny(kit, opts))!;
      return graded(exercises).filter((e) => HEARD.has(e.kind));
    };
    const off = ALL_SKILLS.filter((s) => s !== "listening");
    expect(await heard({ off })).not.toEqual([]);
    expect(await heard({ off, noVoice: true })).toEqual([]);
  });

  it("the grammar lesson and the card of a new word stay", async () => {
    const plan = steps(
      { items: [ref.newWord("w1")] },
      { items: gRefs("inversion", 5), topic: "inversion" },
    );
    const kit = await withPlan(plan, {
      starter: starterList(1, 30),
      topicSentences: { inversion: 20 },
    });
    const off = [...ALL_SKILLS];
    const words = (await startAny(kit, { off }))!.exercises;
    expect(words.map((e) => e.kind)).toContain("meet");
    for (const e of graded(words)) await answer(kit, e);
    const grammar = (await startAny(kit, { off }))!.exercises;
    expect(grammar.filter((e) => e.fromTopic)).toHaveLength(5);
  });
});

describe("an item that cannot be asked", () => {
  /** No meaning, no sentence and no voice for "leeg". */
  const bare: NonNullable<Kit["practice"]> = bareKit(["leeg"]);
  const events = dueItems(6, DAY0, ["leeg", "b", "c", "d", "e", "f"]);

  it("lets the others be asked, and the day is done when only such items are left", async () => {
    const storage = memoryStorage();
    const kit = await setup({ starter: [], events, practice: bare, storage });
    const { exercises } = await start(kit);
    expect(
      graded(exercises)
        .map((e) => e.key)
        .sort(),
    ).toEqual(["b", "c", "d", "e", "f"]);
    for (const [i, e] of graded(exercises).entries()) {
      expect((await look(kit)).progress).toMatchObject({ done: i, finished: false });
      await answer(kit, e);
    }
    expect((await look(kit)).progress).toMatchObject({ finished: true, left: 0, total: 5 });
    expect(await startAny(kit)).toBeNull();
    const answers = await kit.repo.practiceAnswers("nl");
    expect(answers.filter((a) => a.key === "leeg" && a.at >= DAY0)).toEqual([]);
    // It stays due, so the next day has it again.
    kit.clock.set(AT_9 + DAY);
    const t = await look(kit);
    expect(itemsOf(t.plan)).toContain(ref.item("leeg", "recall"));
    expect(t.progress.done).toBe(0);
  });

  it("is still done after the app starts again, and asked when the device can", async () => {
    const plan = steps({ items: ["leeg", "b", "c", "d"].map((k) => ref.item(k, "recall")) });
    const storage = memoryStorage();
    let voice = false;
    const o: Kit = { events, storage, practice: { ...bare, canHear: async () => voice } };
    const kit = await withPlan(plan, o);
    const { exercises } = await start(kit);
    voice = true;
    expect(graded((await start(kit)).exercises).map((e) => e.key)).toContain("leeg");
    voice = false;
    await start(kit);
    for (const e of graded(exercises)) await answer(kit, e);
    expect((await look(kit)).progress.finished).toBe(true);
    const again = await withPlan(plan, o);
    for (const e of graded(exercises)) await answer(again, e);
    expect((await look(again)).progress.finished).toBe(true);
  });

  it("a lesson of only such items is passed over", async () => {
    const plan = steps({ items: ["leeg", "b", "c"].map((k) => ref.item(k, "recall")) });
    const kit = await withPlan(
      { ...plan, lessonSize: 5 },
      {
        events: [...events, ...dueItems(4, DAY0, ["g", "h", "i", "j"])],
        practice: bare,
      },
    );
    for (const k of ["b", "c"]) await kit.repo.append(answered(k, AT_9 - MIN));
    expect(await startAny(kit)).toBeNull();
    expect((await look(kit)).progress.finished).toBe(true);
  });

  it("cards without a word wait for Review: they are no items that cannot be asked", async () => {
    const wordless = [100, 101, 102].map((id) => ({ key: null, id, due: DAY0 - DAY }));
    const kit = await setup({ starter: [], events: [cards(wordless)] });
    expect(await startAny(kit)).toBeNull();
    expect((await look(kit)).progress).toMatchObject({ done: 0, finished: false });
  });

  it("cards without a word are flashcards of the day like the others", async () => {
    const wordless = [100, 101, 102].map((id) => ({ key: null, id, due: DAY0 - DAY }));
    const kit = await setup({
      starter: [],
      events: [...usedApp(), cards(wordless), ...dueItems(4, DAY0)],
    });
    const first = await look(kit);
    expect(first.progress).toMatchObject({ total: 7, lessons: 1, lessonsLeft: 1 });
    expect(first.next).toEqual({ review: 7 });
    for (const [i, id] of [100, 101, 102].entries()) {
      const v = await look(kit);
      expect(v.next).toEqual({ review: 7 - i });
      expect(v.progress).toMatchObject({ total: 7, done: i, lessons: 1, lessonsLeft: 1 });
      expect(await kit.services.startToday()).toBeNull();
      await kit.services.answerReview(id, 3, 2000);
    }
    expect((await look(kit)).next).toEqual({ review: 4 });
    expect(await playCards(kit)).toHaveLength(4);
    const done = await look(kit);
    expect([done.next, done.progress.finished, done.progress.done]).toEqual([null, true, 7]);
  });

  it("only the cards of the list wait on Review, also when it was made again with fewer", async () => {
    const wordless = Array.from({ length: 40 }, (_, i) => ({
      key: null,
      id: 100 + i,
      due: DAY0 - DAY,
    }));
    const events = [...usedApp(), ...slowCards(), cards(wordless)];
    const kit = await setup({ starter: [], events });
    expect((await look(kit)).next).toEqual({ review: 40 });
    await kit.services.saveSettings({ minutesPerDay: 5 });
    const v = await look(kit);
    expect([v.progress.left, v.next]).toEqual([10, { review: 10 }]);
  });
});

describe("the day's grammar lesson", () => {
  const plan = steps({ topic: "negation", items: gRefs("negation", 8) });

  it("with 5 of its 8 exercises is done when it ends", async () => {
    const kit = await withPlan(plan, { topicSentences: { negation: 5 } });
    const { exercises } = await start(kit);
    expect(exercises).toHaveLength(5);
    expect(exercises.map((e) => e.planRefs)).toEqual([
      ...gRefs("negation", 4).map((r) => [r]),
      gRefs("negation", 8).slice(4),
    ]);
    for (const [i, e] of exercises.entries()) {
      expect((await look(kit)).progress.done).toBe(i);
      await answer(kit, e, i > 0);
    }
    expect((await look(kit)).progress).toMatchObject({ total: 5, done: 5, finished: true });
    expect(await kit.repo.practiceItems("nl")).toEqual([]);
  });

  it("left halfway goes on with its own exercises, also with fewer than 5 left", async () => {
    const kit = await withPlan(plan, { topicSentences: { negation: 40 } });
    const { exercises } = await start(kit);
    for (const e of exercises.slice(0, 6)) await answer(kit, e);
    const rest = (await start(kit)).exercises;
    expect(rest.map((e) => e.planRefs)).toEqual(
      gRefs("negation", 8)
        .slice(6)
        .map((r) => [r]),
    );
    const texts = exercises.slice(0, 6).map((e) => e.answer);
    expect(rest.filter((e) => texts.includes(e.answer))).toEqual([]);
    for (const e of rest) await answer(kit, e);
    expect((await look(kit)).progress.finished).toBe(true);
  });

  it("takes the next topic that builds 5 when its own builds nothing, with the plan's refs", async () => {
    const kit = await withPlan(plan, { topicSentences: { "modal-verbs": 4, imperative: 6 } });
    const { exercises, stepName } = await start(kit);
    expect(exercises.map((e) => e.topic)).toEqual(Array(6).fill("imperative"));
    expect(stepName).toBe(grammarTopic("imperative")!.title);
    expect(exercises.flatMap((e) => e.planRefs ?? [])).toEqual(gRefs("negation", 8));
    // Left halfway it goes on with the topic it began, although its own has sentences now, and
    // with the rest of its 6 exercises.
    for (const e of exercises.slice(0, 2)) await answer(kit, e);
    kit.sentences["negation"] = 40;
    kit.sentences["imperative"] = 40;
    expect((await start(kit)).exercises.map((e) => e.topic)).toEqual(Array(4).fill("imperative"));
  });

  it("two lessons of a day never have one topic", async () => {
    const two = steps(
      { topic: "negation", items: gRefs("negation", 5) },
      { topic: "modal-verbs", items: gRefs("modal-verbs", 5) },
    );
    const kit = await withPlan(two, { topicSentences: { imperative: 40, questions: 40 } });
    const topics = [];
    for (let i = 0; i < 2; i++) {
      const { exercises } = await start(kit);
      topics.push(exercises[0]!.topic);
      for (const e of exercises) await answer(kit, e);
    }
    expect(new Set(topics).size).toBe(2);
    // A topic that is in the day as its own lesson is no stand-in for another one.
    const other = await withPlan(two, { topicSentences: { "modal-verbs": 40 } });
    // The first lesson can ask nothing, so it is no lesson of the day.
    expect(await start(other)).toMatchObject({
      lesson: { index: 1, of: 1 },
      stepName: grammarTopic("modal-verbs")!.title,
    });
  });

  it("is not blocked by a more-due word of another topic asked as grammar", async () => {
    const kit = await withPlan(plan, { topicSentences: { imperative: 6 } });
    // As Today keeps it: a word answer of the day, with the word's ref and no `fromTopic`.
    const word = topicAnswered("imperative", AT_9 - MIN, [ref.item("brug", "recall")]);
    delete (word as { fromTopic?: true }).fromTopic;
    await kit.repo.append({
      ...word,
      key: "brug",
      skill: "recall",
      state: (answered("brug", AT_9 - MIN, { due: AT_9 + DAY }) as Answered).state,
    } as AppEvent);
    expect((await start(kit)).exercises.map((e) => e.topic)).toEqual(Array(6).fill("imperative"));
  });

  it("without the server takes a topic that builds here, and asks the server once", async () => {
    let asked = 0;
    const kit = await withPlan(plan, {
      practice: {
        topicMaterial: async () => {
          asked++;
          return { sentences: [], words: [], unreachable: true };
        },
      },
    });
    expect(await startAny(kit)).toBeNull();
    expect(asked).toBe(1);
    await expect(
      kit.services.startTopicPractice({
        topicId: "negation",
        detects: ["negation"],
        kinds: ["scramble"],
      }),
    ).rejects.toThrow(ServerUnreachableError);
  });

  it("waits when no topic builds: the next lesson opens, and it is tried again later", async () => {
    const words = Array.from({ length: 10 }, (_, i) => ref.item(`item${i}`, "recall"));
    const kit = await withPlan(
      steps(
        { items: words },
        { topic: "negation", items: gRefs("negation", 8) },
        { topic: "modal-verbs", items: gRefs("modal-verbs", 5) },
      ),
      { events: dueItems(10, DAY0), topicSentences: { "modal-verbs": 20 } },
    );
    await look(kit);
    await playCards(kit);
    // Its exercises are not in the day as long as there is nothing to ask.
    const topics = async () =>
      new Set((await kit.services.startToday())!.exercises.map((e) => e.topic));
    expect(await topics()).toEqual(new Set(["modal-verbs"]));
    expect((await look(kit)).next).toMatchObject({ index: 2, of: 2, left: 5 });
    kit.sentences["negation"] = 9;
    kit.clock.set(AT_9 + 11 * MIN);
    await look(kit);
    await kit.services.todayCounted();
    expect((await look(kit)).next).toMatchObject({ index: 2, of: 3, left: 8 });
    expect(await topics()).toEqual(new Set(["negation"]));
  });

  it("is counted after the lesson that Practice counts, and Start does not wait", async () => {
    let over = () => {};
    const counting = new Promise<void>((done) => (over = done));
    const kit = await withPlan(
      steps(
        { items: [ref.item("item0", "recall")] },
        { topic: "negation", items: gRefs("negation", 8) },
      ),
      { events: dueItems(1, DAY0), topicSentences: { negation: 9 }, counting: () => counting },
    );
    expect((await look(kit)).counting).toBe(true);
    await new Promise((done) => setTimeout(done, 100));
    expect((await look(kit)).counting).toBe(true);
    expect((await start(kit)).lesson).toMatchObject({ step: "words" });
    over();
    await kit.services.todayCounted();
    expect((await look(kit)).counting).toBe(false);
  });

  it("does not keep the day open when no topic builds", async () => {
    const kit = await withPlan(
      steps(
        { items: Array.from({ length: 10 }, (_, i) => ref.item(`item${i}`, "recall")) },
        { topic: "negation", items: gRefs("negation", 8) },
      ),
      { events: dueItems(10, DAY0) },
    );
    for (const e of graded((await start(kit)).exercises)) await answer(kit, e);
    expect(await startAny(kit)).toBeNull();
    expect((await look(kit)).progress).toMatchObject({ finished: true, total: 10, done: 10 });
  });

  it("is not done by a word exercise on its topic, nor by practice of the topic by choice", async () => {
    const kit = await withPlan(plan, { topicSentences: { negation: 40 } });
    await kit.repo.append({
      ...answered("fiets", AT_9, { kind: "scramble" }),
      topic: "negation",
    } as AppEvent);
    await kit.repo.append(topicAnswered("negation", AT_9));
    const chosen = await kit.services.startTopicPractice({
      topicId: "negation",
      detects: grammarTopic("negation")!.detects,
      kinds: ["scramble"],
    });
    expect(chosen[0]!.planRefs).toBeUndefined();
    await answer(kit, chosen[0]!);
    expect((await look(kit)).progress.done).toBe(0);
  });
});

/** Sentences that a grammar topic can ask. */
const sentencesOf = (name: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    text: `Wij zien ${name} nummer ${i} niet.`,
    translation: `no ${i}`,
    marks: [[0, 3]] as [number, number][],
    source: "tatoeba" as const,
    key: "wij",
  }));

describe("the number of a grammar lesson", () => {
  const words = Array.from({ length: 10 }, (_, i) => ref.item(`item${i}`, "recall"));
  const plan = steps({ items: words }, { topic: "negation", items: gRefs("negation", 8) });
  const events = dueItems(10, DAY0);
  /** What Today says once the lesson is made. */
  const counted = async (kit: TodayKit) => {
    await look(kit);
    await kit.services.todayCounted();
    return look(kit);
  };
  const usedSentences = (kit: TodayKit) => kit.storage.getItem("vuurtoren.topicUsed");
  const doWords = async (kit: TodayKit) => {
    for (const e of graded((await start(kit)).exercises)) await answer(kit, e);
  };

  it("is not said before it is known, and then it is the number of the lesson", async () => {
    const kit = await withPlan(plan, { events, topicSentences: { negation: 5 } });
    const first = await look(kit);
    expect(first.counting).toBe(true);
    expect(first.holds.map((h) => h && [h.cards, h.grammar])).toEqual([[10, 0], null]);
    // The flashcards are known at once.
    expect(first.next).toEqual({ review: 10 });
    expect([countLine(first), lessonsLine(first), nextLine(first)]).toEqual([null, null, null]);

    const v = await counted(kit);
    expect(v.counting).toBe(false);
    expect(v.holds[1]).toMatchObject({ grammar: 5 });
    expect(v.progress).toMatchObject({ total: 15, left: 15, lessons: 2 });
    expect(v.progress.steps[1]).toMatchObject({ total: 5, done: 0, lessons: 1 });
    expect(countLine(v)).toBe("15 to practice today");

    await doWords(kit);
    expect((await look(kit)).next).toEqual({ index: 2, of: 2, left: 5, done: 0 });
    const { exercises, lesson } = await start(kit);
    expect([exercises.length, lesson.planned, lesson.refs.length]).toEqual([5, 5, 5]);
    for (const [i, e] of exercises.entries()) {
      await answer(kit, e);
      const now = await look(kit);
      expect(now.progress).toMatchObject({ total: 15, left: 4 - i });
      expect(now.holds[1]).toMatchObject({ grammar: 5 });
    }
    expect((await look(kit)).progress.finished).toBe(true);
    // The other device reads it from the answers.
    const other = await setup({ deviceId: "z", starter: [] });
    await sync(kit, other);
    const there = await look(other);
    expect([there.counting, there.progress.total, there.progress.done]).toEqual([false, 15, 15]);
  });

  it("marks its sentences as shown at Start, not when it is counted", async () => {
    const kit = await withPlan(steps(plan.steps[1] as never), { topicSentences: { negation: 40 } });
    await counted(kit);
    expect(usedSentences(kit)).toBeNull();
    const { exercises } = await start(kit);
    expect(Object.keys(JSON.parse(usedSentences(kit)!).negation)).toHaveLength(8);
    // A second go takes a sentence the lesson does not have.
    const again = (await kit.services.comeBack(exercises[0]!))!;
    expect(exercises.map((e) => e.answer)).not.toContain(again.answer);
  });

  it("says the topic that takes the place of its own", async () => {
    const kit = await withPlan(plan, { events, topicSentences: { imperative: 6 } });
    const v = await counted(kit);
    expect(v.stepNames).toEqual(["Your words", grammarTopic("imperative")!.title]);
    expect(v.holds[1]).toMatchObject({ grammar: 6 });
  });

  it("without the server it is in no number, and it comes back in full with the server", async () => {
    const kit = await withPlan(plan, { events, topicSentences: { negation: 40 }, offline: true });
    const v = await counted(kit);
    expect(v.progress).toMatchObject({ total: 10, lessons: 1, lessonsLeft: 1 });
    expect(v.holds).toHaveLength(1);
    expect(v.next).toEqual({ review: 10 });
    kit.server.offline = false;
    kit.clock.set(AT_9 + 2 * MIN);
    // Asked again after this look, and used from the next one on.
    await counted(kit);
    expect((await look(kit)).progress).toMatchObject({ total: 18, lessons: 2 });
    await doWords(kit);
    expect((await start(kit)).exercises).toHaveLength(8);
  });

  it("Start opens what the last look said, also when a longer lesson was made since", async () => {
    let few = true;
    const kit = await withPlan(steps(plan.steps[1] as never), {
      practice: {
        topicMaterial: async () => ({
          words: [],
          sentences: Array.from({ length: few ? 5 : 40 }, (_, i) => ({
            text: `Wij zien nummer ${i} niet.`,
            translation: `no ${i}`,
            marks: [[0, 3]] as [number, number][],
            source: "tatoeba" as const,
            key: "wij",
          })),
          ...(few ? { unreachable: true } : {}),
        }),
      },
    });
    expect((await counted(kit)).next).toMatchObject({ left: 5 });
    few = false;
    kit.clock.set(AT_9 + 2 * MIN);
    expect((await look(kit)).next).toMatchObject({ left: 5 });
    await kit.services.todayCounted();
    expect((await start(kit)).exercises).toHaveLength(5);
    // Opened, it stays as it is.
    expect((await look(kit)).next).toMatchObject({ left: 5 });
  });

  it("a lesson of 5 left halfway has the rest of the 5 after the app starts again", async () => {
    const storage = memoryStorage();
    const o = { storage, topicSentences: { negation: 5 } };
    const kit = await withPlan(steps(plan.steps[1] as never), o);
    for (const e of (await start(kit)).exercises.slice(0, 2)) await answer(kit, e);
    const again = await setup({
      storage,
      deviceId: "z",
      starter: [],
      topicSentences: { negation: 40 },
    });
    await sync(kit, again);
    const v = await counted(again);
    expect(v.next).toEqual({ index: 1, of: 1, left: 3, done: 2 });
    expect(v.progress).toMatchObject({ total: 5, done: 2 });
    for (const e of (await start(again)).exercises) await answer(again, e);
    expect((await look(again)).progress).toMatchObject({ total: 5, done: 5, finished: true });
    expect(await startAny(again)).toBeNull();
  });

  it("a lesson left halfway comes back with the server after the app started offline", async () => {
    const o = { topicSentences: { negation: 40 } };
    const kit = await withPlan(steps(plan.steps[1] as never), o);
    for (const e of (await start(kit)).exercises.slice(0, 3)) await answer(kit, e);
    const again = await setup({ ...o, deviceId: "z", starter: [], offline: true });
    await sync(kit, again);
    expect((await counted(again)).progress).toMatchObject({ total: 3, done: 3 });
    again.server.offline = false;
    again.clock.set(AT_9 + HOUR);
    await counted(again);
    const v = await look(again);
    expect(v.progress).toMatchObject({ total: 8, done: 3, finished: false });
    expect(v.next).toEqual({ index: 1, of: 1, left: 5, done: 3 });
    expect((await start(again)).exercises).toHaveLength(5);
  });

  describe("a day that has begun keeps its topics", () => {
    const nameOf = async (kit: TodayKit) => (await look(kit)).stepNames[1];
    /** What the app is after a reload: the same log and storage, and nothing in memory. */
    const reload = async (kit: TodayKit, o: Kit) => {
      const again = await setup({ storage: kit.storage, deviceId: "z", starter: [], ...o });
      await sync(kit, again);
      again.clock.set(kit.clock.now());
      return again;
    };

    it("after a reload, when its topic gives nothing at that moment", async () => {
      const kit = await withPlan(plan, { events, topicSentences: { negation: 6 } });
      const before = await counted(kit);
      expect(before.stepNames[1]).toBe(grammarTopic("negation")!.title);
      await doWords(kit);
      const again = await reload(kit, { topicSentences: { imperative: 40 } });
      const v = await counted(again);
      expect([v.stepNames[1], v.progress.total]).toEqual([before.stepNames[1], 16]);
      const { exercises, stepName } = await start(again);
      expect([stepName, exercises.length]).toEqual([before.stepNames[1], 6]);
      // Its sentences are shown ones from here on, as those of a lesson made in this run.
      expect(Object.keys(JSON.parse(usedSentences(again)!).negation)).toHaveLength(6);
      for (const e of exercises) await answer(again, e);
      expect((await look(again)).progress).toMatchObject({ total: 16, done: 16, finished: true });
    });

    it("after a reload in the middle of the grammar lesson, with the rest of it", async () => {
      const kit = await withPlan(plan, { events, topicSentences: { imperative: 6 } });
      await counted(kit);
      await doWords(kit);
      const { exercises } = await start(kit);
      for (const e of exercises.slice(0, 2)) await answer(kit, e);
      const again = await reload(kit, { topicSentences: { negation: 40 } });
      expect((await counted(again)).stepNames[1]).toBe(grammarTopic("imperative")!.title);
      expect((await start(again)).exercises.map((e) => e.answer)).toEqual(
        exercises.slice(2).map((e) => e.answer),
      );
    });

    it("when the server comes back between two lessons, and after a sync", async () => {
      let away = true;
      // The own topic needs the server, and the learner's texts have sentences for another one.
      const kit: TodayKit = await withPlan(plan, {
        events,
        deps: {
          practice: {
            lessonFromRefs: (...a) => kit.practice.lessonFromRefs(...a),
            freshCount: async () => 0,
            grammarAhead: async (refs) => ({
              exercises: refs.map(
                (r) =>
                  ({
                    id: r,
                    kind: "scramble",
                    topic: away ? "imperative" : "negation",
                    planRefs: [r],
                  }) as never,
              ),
              unreachable: away,
              opened: () => undefined,
            }),
          },
        },
      });
      const first = (await counted(kit)).stepNames[1];
      away = false;
      kit.clock.set(AT_9 + 2 * MIN);
      await look(kit);
      // Another lesson is made here, and the first answer of the day comes before the next look.
      await kit.services.todayCounted();
      await doWords(kit);
      expect(first).toBe(grammarTopic("imperative")!.title);
      expect(await nameOf(kit)).toBe(first);
      const other = await setup({ deviceId: "y", starter: [] });
      await sync(kit, other);
      kit.clock.set(AT_9 + 4 * MIN);
      await counted(kit);
      expect(await nameOf(kit)).toBe(first);
    });
  });

  describe("is tried again without the server only when that can help", () => {
    /** Own texts give `few` sentences, and the server does not answer. */
    const own = async (few: number[], deviceId = "d") => {
      let asked = 0;
      const kit = await setup({
        deviceId,
        starter: [],
        practice: {
          topicMaterial: async () => ({
            words: [],
            sentences: sentencesOf("eigen", few[Math.min(asked++, few.length - 1)]!),
            unreachable: true,
          }),
        },
      });
      return { kit, asked: () => asked };
    };
    const later = async (kit: TodayKit) => {
      kit.clock.set(kit.clock.now() + 2 * MIN);
      return counted(kit);
    };
    const one = planned(steps(plan.steps[1] as never));

    it("not when it was opened", async () => {
      const { kit, asked } = await own([6]);
      await kit.repo.append(one);
      await start(kit);
      expect((await later(kit)).next).toMatchObject({ left: 6 });
      expect(asked()).toBe(1);
    });

    it("not when it was begun and has exercises", async () => {
      const first = await own([6]);
      await first.kit.repo.append(one);
      for (const e of (await start(first.kit)).exercises.slice(0, 2)) await answer(first.kit, e);
      const { kit, asked } = await own([6], "z");
      await sync(first.kit, kit);
      const { next } = await counted(kit);
      const before = asked();
      expect((await later(kit)).next).toEqual(next);
      expect(asked()).toBe(before);
    });

    it("a shorter lesson does not take the place of a longer one", async () => {
      const { kit, asked } = await own([6, 5]);
      await kit.repo.append(one);
      expect((await counted(kit)).next).toMatchObject({ left: 6 });
      await later(kit);
      expect(asked()).toBe(2);
      expect((await look(kit)).next).toMatchObject({ left: 6 });
    });
  });

  it("a server that takes the question and stays silent holds it for 10 seconds in all", async () => {
    const two = steps(
      { items: words },
      { topic: "negation", items: gRefs("negation", 5) },
      { topic: "modal-verbs", items: gRefs("modal-verbs", 5) },
    );
    let silent = true;
    const kit = await withPlan(two, {
      events,
      practice: {
        topicMaterial: (detects) =>
          silent
            ? new Promise((done) => setTimeout(done, 120_000))
            : Promise.resolve({ words: [], sentences: sentencesOf(detects[0]!, 8) }),
      },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      expect((await look(kit)).counting).toBe(true);
      const { ms } = await waited(() => kit.services.todayCounted());
      expect(ms).toBeLessThanOrEqual(10_000);
      const v = await look(kit);
      expect([v.counting, v.progress.total, v.progress.lessons]).toEqual([false, 10, 1]);
      for (const e of graded((await start(kit)).exercises)) await answer(kit, e);
      expect(await startAny(kit)).toBeNull();
      // A minute later it is asked again.
      silent = false;
      kit.clock.set(AT_9 + 2 * MIN);
      await look(kit);
      await waited(() => kit.services.todayCounted());
      expect((await look(kit)).progress).toMatchObject({ total: 20, left: 10, lessons: 3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is made once at a time, asks no AI, and is not used on another day", async () => {
    let running = 0;
    let most = 0;
    let give: (() => void)[] = [];
    const fill = vi.fn();
    const two = steps(
      { topic: "negation", items: gRefs("negation", 5) },
      { topic: "modal-verbs", items: gRefs("modal-verbs", 5) },
    );
    const kit = await withPlan(two, {
      practice: {
        aiSentences: { ready: () => true, fill },
        topicMaterial: async (detects) => {
          most = Math.max(most, ++running);
          await new Promise<void>((done) => give.push(done));
          running--;
          return {
            words: [],
            sentences: Array.from({ length: 5 }, (_, i) => ({
              text: `Wij zien ${detects[0]} nummer ${i} niet.`,
              translation: `no ${i}`,
              marks: [[0, 3]] as [number, number][],
              source: "tatoeba" as const,
              key: "wij",
            })),
          };
        },
      },
    });
    for (let i = 0; i < 3; i++) expect((await look(kit)).counting).toBe(true);
    await vi.waitFor(() => expect(give).toHaveLength(1));
    const opening = startAny(kit, { aiSentences: true });
    // The day ends while the first lesson is made: the second one is not made any more.
    kit.clock.set(AT_9 + DAY);
    give.forEach((done) => done());
    give = [];
    await kit.services.todayCounted();
    expect([most, give.length]).toEqual([1, 0]);
    // The new day has no plan with grammar, so there is no lesson of yesterday.
    expect(await opening).toBeNull();
    expect(fill).not.toHaveBeenCalled();
  });
});

describe("a missed exercise of a grammar lesson", () => {
  const plan = steps({ topic: "negation", items: gRefs("negation", 8) });
  const score = async (kit: TodayKit) =>
    (await kit.repo.topicAnswers("nl")).map((a) => [a.topic, a.correct]);

  it("comes back once with another sentence, which counts for nothing", async () => {
    const kit = await withPlan(plan, { topicSentences: { negation: 40 } });
    const { exercises } = await start(kit);
    await answer(kit, exercises[0]!, false);
    await answer(kit, exercises[1]!, false);
    const goes = [
      (await kit.services.comeBack(exercises[0]!))!,
      (await kit.services.comeBack(exercises[1]!))!,
    ];
    for (const e of goes) {
      expect(e).toMatchObject({ topic: "negation", fromTopic: true, repeat: true });
      expect(e.id.endsWith("-again")).toBe(true);
      expect(e.planRefs).toBeUndefined();
    }
    const texts = [...exercises, ...goes].map((e) => e.answer);
    expect(new Set(texts).size).toBe(texts.length);
    const before = (await look(kit)).progress.done;
    for (const e of goes) await answer(kit, e);
    expect((await look(kit)).progress.done).toBe(before);
    expect(await score(kit)).toEqual([
      ["negation", false],
      ["negation", false],
    ]);
    expect(await kit.repo.practiceItems("nl")).toEqual([]);
    // The answers are kept.
    expect(await kit.repo.answersBetween("nl", DAY0, DAY0 + DAY)).toHaveLength(4);
  });

  it("comes back with its own sentence when the topic has no other", async () => {
    const kit = await withPlan(plan, { topicSentences: { negation: 5 } });
    const { exercises } = await start(kit);
    const back = (await kit.services.comeBack(exercises[4]!))!;
    expect(back.answer).toBe(exercises[4]!.answer);
    expect(back.id).toBe(`${exercises[4]!.id}-again`);
    await answer(kit, exercises[4]!, false);
    expect((await look(kit)).progress.done).toBe(1);
    await answer(kit, back);
    expect((await look(kit)).progress.done).toBe(1);
  });

  it("does not change the pace of the next days", async () => {
    const pace = async (again: boolean) => {
      const kit = await withPlan(plan, { topicSentences: { negation: 40 } });
      for (const e of (await start(kit)).exercises) {
        await answer(kit, e, false, 40_000);
        if (again) await answer(kit, (await kit.services.comeBack(e))!, true, 0);
      }
      kit.clock.set(AT_9 + DAY);
      return (await look(kit)).plan.pace;
    };
    expect(await pace(true)).toBe(await pace(false));
  });
});

describe("after Undo", () => {
  it("a new word answered on Review is asked again in the lesson", async () => {
    const kit = await setup({ starter: starterList(1, 30) });
    const [r] = itemsOf((await look(kit)).plan);
    const id = (await kit.repo.nativeKeyCards("nl", [refKey(r!)], DAY0))[0]!.card.id;
    await kit.services.answerReview(id, 3, 2000);
    // In its step it is open (307).
    expect((await start(kit)).lesson.refs).toContain(r);
    kit.clock.set(kit.clock.now() + 1000);
    const { reviewId } = await kit.services.answerReview(id, 3, 2000);
    expect((await start(kit)).lesson.refs).not.toContain(r);
    await kit.services.undoReview(id, reviewId);
    expect((await look(kit)).progress.done).toBe(0);
    const again = await start(kit);
    expect(again.lesson.refs).toContain(r);
    expect(graded(again.exercises)).toHaveLength(10);
  });
});

describe("practice by choice on a day with a plan", () => {
  it("after the list takes no item of tomorrow", async () => {
    const kit = await setup({
      starter: [],
      events: [...OTHERS, ...dueItems(2, DAY0), ...dueItems(1, DAY0 + DAY + HOUR, ["morgen"])],
    });
    for (const e of graded((await start(kit)).exercises)) await answer(kit, e);
    expect((await look(kit)).progress.finished).toBe(true);
    const chosen = await kit.services.startPractice({ dueOnly: false });
    expect(chosen.length).toBeGreaterThan(0);
    expect(chosen.map((e) => e.key)).not.toContain("morgen");
  });

  /** Ten words of the learner, each answered right once. */
  const TEN = Array.from({ length: 10 }, (_, i) => `ten${i}`);
  const once = (at: number, o: Parameters<typeof answered>[2]) => [
    startDay(DAY0 - 30 * DAY),
    ...KNOWN_WORDS,
    ...TEN.flatMap((k) => [word(k, "learning"), answered(k, at, o)]),
  ];

  it("asks no word above its open rung", async () => {
    const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
    const rungs = async (plan: boolean) => {
      const kit = await setup({ starter: [], events });
      if (plan) await look(kit);
      const lesson = graded(await kit.services.startPractice());
      expect(lesson).toHaveLength(10);
      return new Set(lesson.map((e) => stageOf(STEP_OF[e.kind])));
    };
    expect([...(await rungs(true))]).toEqual([1]);
    // A day without a plan is as it was.
    expect(await rungs(false)).toContain(3);
  });

  it("does not ask a word in the same way twice on a day", async () => {
    const today = once(AT_9 - 10 * MIN, { skill: "recognition", kind: "scramble" });
    const kit = await setup({ starter: [], events: today });
    await look(kit);
    const lesson = graded(await kit.services.startPractice({ keys: TEN }));
    expect(lesson).toHaveLength(10);
    expect(lesson.map((e) => e.kind)).not.toContain("scramble");
  });

  it("a second try at speaking moves no date", async () => {
    const kit = await setup({ starter: [], events: once(DAY0 - 2 * DAY, { due: DAY0 }) });
    const [ex] = graded(await kit.services.startPractice({ keys: TEN }));
    await answer(kit, ex!, false);
    const missed = await item(kit, ex!.key);
    kit.clock.set(AT_9 + MIN);
    await answer(kit, { ...ex!, repeat: true });
    expect(await item(kit, ex!.key)).toEqual(missed);
  });

  it("asks every due word the screen counts in one lesson", async () => {
    // Never right above Understand, two words in each skill.
    const kinds: [Skill, ExerciseKind][] = [
      ["recognition", "meaning-choice"],
      ["gender", "gender"],
      ["form", "verb-form"],
      ["recall", "cloze-typed"],
      ["listening", "dictation"],
    ];
    const events = TEN.flatMap((k, i) => {
      const [skill, kind] = kinds[i % 5]!;
      return [
        word(k, "learning"),
        answered(k, DAY0 - 2 * DAY, { skill, kind, correct: false, due: DAY0 }),
      ];
    });
    const kit = await setup({ starter: [], events: [startDay(DAY0 - 30 * DAY), ...events] });
    await look(kit);
    expect((await kit.services.practiceOverview()).due).toBe(10);
    const lesson = graded(await kit.services.startPractice({ dueOnly: true, size: 10 }));
    expect(lesson.map((e) => e.key).sort()).toEqual([...TEN].sort());
    expect(new Set(lesson.map((e) => stageOf(STEP_OF[e.kind])))).toEqual(new Set([1]));
    for (const e of lesson) await answer(kit, e);
    expect((await kit.services.practiceOverview()).due).toBe(0);
  });

  it("a short lesson of due words takes the ones that wait longest", async () => {
    const events = [...OTHERS, ...dueItems(4, DAY0 - DAY, ["z", "y", "x", "v"])];
    const kit = await setup({ starter: [], events });
    await look(kit);
    const lesson = graded(await kit.services.startPractice({ dueOnly: true, size: 2 }));
    expect(lesson.map((e) => e.key).sort()).toEqual(["y", "z"]);
  });

  it("asks them in the same order with more due words than the lesson holds", async () => {
    const keys = ["z", "y", "x", "v", "u", "t", "s", "r"];
    const events = [...OTHERS, ...dueItems(8, DAY0 - DAY, keys)];
    const kit = await setup({ starter: [], events });
    await look(kit);
    const lesson = graded(await kit.services.startPractice({ dueOnly: true, size: 4 }));
    expect(lesson.map((e) => e.key)).toEqual(["z", "y", "x", "v"]);
  });

  describe("due words that cannot be asked", () => {
    const has = (l: string) => !l.startsWith("leeg");
    /** No Dutch voice, and no meaning and no sentence for the words "leeg0", "leeg1" and so on. */
    const practice: NonNullable<Kit["practice"]> = {
      canHear: async () => false,
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas
            .filter(has)
            .map((l) => [l, [{ pos: "noun", glosses: [`${l}-en`], article: null }]]),
        ),
      data: {
        degraded: () => false,
        forms: async () => ({}),
        similar: async () => ({}),
        sentences: async (_l: string, lemmas: string[]) =>
          Object.fromEntries(
            lemmas.filter(has).map((l) => [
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
      } as unknown as PracticeData,
    };
    const normal = ["aap", "beer", "draak", "ezel", "fiets"];
    /** The words asked in a lesson of 5 when `n` words that cannot be asked are due longest. */
    const askedAfter = async (n: number) => {
      const empty = Array.from({ length: n }, (_, i) => `leeg${i}`);
      const events = [
        ...dueItems(n, DAY0 - DAY, empty),
        ...dueItems(5, DAY0, normal),
        ...[...empty, ...normal].map((k) => word(k, "learning")),
      ];
      const kit = await setup({ starter: [], events, practice });
      await look(kit);
      const lesson = graded(
        await kit.services.startPractice({
          dueOnly: true,
          size: 5,
          skills: ["recognition", "gender", "form", "recall"],
          noVoice: true,
        }),
      );
      return lesson.map((e) => e.key).sort();
    };

    it("do not hold up the ones after them", async () => {
      expect(await askedAfter(5)).toEqual(normal);
    });

    it("do not empty the lesson when there are as many as the lesson looks at", async () => {
      expect(await askedAfter(30)).toEqual(normal);
      expect(await askedAfter(65)).toEqual(normal);
    });
  });

  it("a second go makes no item for tomorrow", async () => {
    const events = once(DAY0 - 2 * DAY, { due: DAY0 });
    const kit = await setup({ starter: [], events });
    await look(kit);
    for (const e of graded(await kit.services.startPractice({ keys: TEN }))) {
      await answer(kit, e, false);
      const missed = await item(kit, e.key);
      const back = await kit.services.comeBack(e);
      if (back) await answer(kit, back);
      expect(await item(kit, e.key)).toEqual(missed);
    }
  });

  describe("without a Dutch voice, where the screen leaves Listening out", () => {
    const skills: Skill[] = ["recognition", "gender", "form", "recall"];
    const noVoice = { canHear: async () => false };

    it("asks no word above its open rung, and nothing to be heard", async () => {
      const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
      const kit = await setup({ starter: [], events, practice: noVoice });
      await look(kit);
      const lesson = graded(await kit.services.startPractice({ skills, size: 10, noVoice: true }));
      expect(lesson).toHaveLength(10);
      expect(lesson.map((e) => stageOf(STEP_OF[e.kind]))).toEqual(Array(10).fill(1));
      expect(lesson.filter((e) => HEARD.has(e.kind))).toEqual([]);
    });

    it("a lesson of due words has only the ones the screen counts", async () => {
      const due = (k: string, skill: Skill, kind: string) =>
        answered(k, DAY0 - 2 * DAY, { skill, kind, due: DAY0 });
      const events = [
        ...OTHERS,
        ...["hoor1", "hoor2"].map((k) => due(k, "listening", "dictation")),
        ...["lees1", "lees2"].map((k) => due(k, "recognition", "meaning-choice")),
      ];
      const kit = await setup({ starter: [], events, practice: noVoice });
      await look(kit);
      const lesson = graded(
        await kit.services.startPractice({ dueOnly: true, size: 2, skills, noVoice: true }),
      );
      expect(lesson.map((e) => e.key).sort()).toEqual(["lees1", "lees2"]);
    });

    it("keeps the rungs when a voice arrives after the screen decided", async () => {
      const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
      const kit = await setup({ starter: [], events, practice: { canHear: async () => true } });
      await look(kit);
      const lesson = graded(await kit.services.startPractice({ skills, size: 10, noVoice: true }));
      expect(lesson.map((e) => stageOf(STEP_OF[e.kind]))).toEqual(Array(10).fill(1));
      expect(lesson.filter((e) => HEARD.has(e.kind))).toEqual([]);
    });

    it("does not wait for the speech engine, also with a plan and due words", async () => {
      const canHear = vi.fn(async () => false);
      const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
      const kit = await setup({ starter: [], events, practice: { canHear } });
      await look(kit);
      canHear.mockClear();
      for (const dueOnly of [false, true])
        await kit.services.startPractice({ skills, size: 10, dueOnly, noVoice: true });
      expect(canHear).not.toHaveBeenCalled();
    });

    it("another skill left out is still the learner's choice", async () => {
      const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
      const kit = await setup({ starter: [], events, practice: noVoice });
      await look(kit);
      const lesson = await kit.services.startPractice({ skills: ["recall"], noVoice: true });
      expect(lesson.length).toBeGreaterThan(0);
      expect(lesson.every((e) => e.askedRung === undefined)).toBe(true);
    });

    it("with a voice, Listening left out under Options is the learner's choice", async () => {
      const events = once(DAY0 - 2 * DAY, { kind: "meaning-choice", due: DAY0 });
      const kit = await setup({ starter: [], events, practice: { canHear: async () => true } });
      await look(kit);
      const lesson = graded(await kit.services.startPractice({ skills, size: 10 }));
      expect(lesson.some((e) => stageOf(STEP_OF[e.kind]) > 1)).toBe(true);
    });
  });

  it("a lesson of due words is never empty while something is due", async () => {
    // A verb form is due, and the word has no forms on this device.
    const events = [
      ...OTHERS,
      answered("lopen", DAY0 - 2 * DAY, { skill: "form", kind: "verb-form", due: DAY0 }),
    ];
    const kit = await setup({ starter: [], events });
    await look(kit);
    expect((await kit.services.practiceOverview()).due).toBe(1);
    const lesson = graded(await kit.services.startPractice({ dueOnly: true }));
    expect(lesson.map((e) => [e.key, e.skill])).toEqual([["lopen", "form"]]);
    await answer(kit, lesson[0]!);
    expect((await kit.services.practiceOverview()).due).toBe(0);
  });

  it("asks the device nothing and stays as it was", async () => {
    const canHear = vi.fn(async () => false);
    const events = [...OTHERS, ...dueItems(4, DAY0, ["aap", "beer", "draak", "ezel"])];
    const kit = await setup({ starter: [], events, practice: { canHear } });
    const lesson = await kit.services.startPractice();
    expect(lesson.length).toBeGreaterThan(0);
    expect(lesson.every((e) => e.askedRung === undefined && e.planRefs === undefined)).toBe(true);
    expect(canHear).not.toHaveBeenCalled();
  });
});
