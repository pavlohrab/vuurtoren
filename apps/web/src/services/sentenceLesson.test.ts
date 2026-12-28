/** The sentences of the day's lesson: what they ask, and that no card changes by them. */
import { type DayPlan, type Exercise, type ItemRef, STEP_OF, ref } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  stateSet,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const WORDS = ["huis", "boom", "fiets"];
/** Words whose card is not due for five days, all of them ready for a sentence. */
const ready = (keys: readonly string[] = WORDS) =>
  cards(keys.map((key, i) => ({ key, id: 10 + i, due: DAY0 + 5 * DAY, lastReview: DAY0 - DAY })));
/** The other words of the sentences: one with a word that is not known is too hard. */
const KNOWN = ["wij", "zien", "niet"].map((key) => stateSet(key, "known"));
/** The server's sentences, for every word but `not`. */
const sentencesBut = (not: readonly string[]) =>
  ({
    degraded: () => false,
    forms: async () => ({}),
    similar: async () => ({}),
    sentences: async (_: string, lemmas: string[]) =>
      Object.fromEntries(
        lemmas
          .filter((l) => !not.includes(l))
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
  }) as never;
const setup = (o: Kit = {}) =>
  todaySetup({ starter: [], events: [...usedApp(), ...KNOWN, ready()], ...o });

const plan: DayPlan = {
  lang: "nl",
  day: DAY0,
  dayEnd: DAY0 + DAY,
  minutes: 20,
  stop: "A2",
  steps: [],
} as unknown as DayPlan;
const placesOf = (n: number): ItemRef[] => Array.from({ length: n }, (_, i) => ref.sentence(i));
const lessonOf = (kit: TodayKit, n: number, words: readonly string[] = WORDS) =>
  kit.practice.sentenceLesson({ places: placesOf(n), words, plan });
const said = (xs: readonly Exercise[]) => xs.map((e) => [e.key, e.planRefs]);

describe("the sentences of a lesson", () => {
  it("gives the places to the first words that have a sentence, in their order", async () => {
    const kit = await setup({ practice: { data: sentencesBut(["boom"]) } });
    const lesson = await lessonOf(kit, 2);
    expect(said(lesson)).toEqual([
      ["huis", ["s:0"]],
      ["fiets", ["s:1"]],
    ]);
    for (const e of lesson)
      for (const of of ["cardId", "startsCard", "askedRung"]) expect(e).not.toHaveProperty(of);
  });

  it("shows no word first and gives no pairs, also when no word was in an exercise yet", async () => {
    const kit = await setup();
    const lesson = await lessonOf(kit, 3);
    expect(said(lesson)).toEqual(WORDS.map((key, i) => [key, [`s:${i}`]]));
    expect(lesson.filter((e) => ["meet", "pairs"].includes(e.kind))).toEqual([]);
  });

  it("leaves places over when the words run out, and is empty when none has a sentence", async () => {
    const kit = await setup({ practice: { data: sentencesBut(["boom"]) } });
    expect(said(await lessonOf(kit, 7))).toHaveLength(2);
    const none = await setup({ practice: { data: sentencesBut(WORDS) } });
    expect(await lessonOf(none, 7)).toEqual([]);
    expect(await lessonOf(kit, 2, [])).toEqual([]);
    expect(await lessonOf(kit, 0)).toEqual([]);
  });

  it("looks past the first words when these have no sentence", async () => {
    const many = Array.from({ length: 70 }, (_, i) => `woord${i}`);
    const kit = await setup({
      events: [...usedApp(), ...KNOWN, ready(many)],
      practice: { data: sentencesBut(many.slice(0, 65)) },
    });
    expect(said(await lessonOf(kit, 3, many))).toEqual([
      ["woord65", ["s:0"]],
      ["woord66", ["s:1"]],
      ["woord67", ["s:2"]],
    ]);
  });

  it("starts at Build, also for a word that began at Understand", async () => {
    const kit = await setup({
      events: [
        ...usedApp(),
        ...KNOWN,
        ready(),
        answered("huis", DAY0 - 3 * DAY, { skill: "recognition", kind: "meaning-choice" }),
      ],
    });
    for (const e of await lessonOf(kit, 3)) expect([3, 4]).toContain(STEP_OF[e.kind]);
  });

  it("asks Write of a word that passed Build", async () => {
    const built = (at: number) => answered("huis", at, { skill: "form", kind: "scramble" });
    const kit = await setup({
      events: [...usedApp(), ...KNOWN, ready(), built(DAY0 - 3 * DAY), built(DAY0 - 2 * DAY)],
    });
    const [ex] = await lessonOf(kit, 1);
    expect(ex).toMatchObject({ key: "huis" });
    expect(STEP_OF[ex!.kind]).toBe(5);
  });
});

describe("only the flashcard sets a word's date (300)", () => {
  const cardsOf = async (kit: TodayKit) =>
    (await kit.repo.nativeKeyCards("nl", WORDS, DAY0)).map((c) => [c.key, c.card.schedule]);
  const reviewsOf = async (kit: TodayKit) =>
    (await kit.repo.events()).filter((e) => e.event.type === "CardReviewed").length;

  it.each([true, false])("an answer to a sentence changes no card (right: %s)", async (correct) => {
    const kit = await setup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    const lesson = await lessonOf(kit, 3);
    for (const e of lesson) await answer(kit, e, correct);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
    const written = await kit.repo.answersBetween("nl", DAY0, DAY0 + DAY);
    expect(written.map((a) => a.planRefs)).toEqual([["s:0"], ["s:1"], ["s:2"]]);
  });

  it("a miss comes back once, for no place and no card", async () => {
    const kit = await setup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    const [ex] = await lessonOf(kit, 3);
    await answer(kit, ex!, false);
    const again = await kit.practice.comeBack(ex!);
    expect(again).toMatchObject({ key: "huis", repeat: true });
    for (const of of ["planRefs", "cardId", "startsCard"]) expect(again).not.toHaveProperty(of);
    await answer(kit, again);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  it("I said it right takes back the miss, and no card changes", async () => {
    const kit = await setup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    const [ex] = await lessonOf(kit, 1);
    await answer(kit, ex!, false);
    await kit.services.answerExercise(ex!, {
      exerciseId: ex!.id,
      answer: ex!.answer,
      hintsUsed: 0,
      ms: 900,
      saidRight: true,
    });
    const written = await kit.repo.practiceAnswers("nl", "huis");
    expect(written.map((a) => a.result)).toEqual([1]);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  it("right in Practice on two days gives the word its step, and its date stays (rule 20)", async () => {
    const kit = await setup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    for (const at of [AT_9, AT_9 + DAY]) {
      kit.clock.set(at);
      const lesson = await kit.services.startPractice({ keys: ["huis"], atRung: 2, size: 1 });
      const ex = lesson.find((e) => e.key === "huis" && STEP_OF[e.kind] >= 3)!;
      await answer(kit, ex);
    }
    expect(await kit.services.creditRung("huis")).toBe(2);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  /** The same words with cards that are due. */
  const due = () =>
    cards(
      WORDS.map((key, i) => ({ key, id: 10 + i, due: DAY0 - DAY, lastReview: DAY0 - 2 * DAY })),
    );
  const dueSetup = (o: Kit = {}) => setup({ events: [...usedApp(), ...KNOWN, due()], ...o });
  const reply = (kit: TodayKit, ex: Exercise, hintsUsed: number) =>
    kit.services.answerExercise(ex, {
      exerciseId: ex.id,
      answer: ex.answer,
      hintsUsed,
      ms: 900,
    });

  it.each([true, false])("a card that is due keeps its date (right: %s)", async (correct) => {
    const kit = await dueSetup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    for (const e of await lessonOf(kit, 3)) await answer(kit, e, correct);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  it("an answer after a hint changes no card", async () => {
    const kit = await dueSetup();
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    const [ex] = await lessonOf(kit, 1);
    await reply(kit, ex!, 1);
    expect(await kit.repo.practiceAnswers("nl", "huis")).toHaveLength(1);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  /** Two sentences for each word, so there is another example. */
  const twoSentences = {
    degraded: () => false,
    forms: async () => ({}),
    similar: async () => ({}),
    sentences: async (_: string, lemmas: string[]) =>
      Object.fromEntries(
        lemmas.map((l) => [
          l,
          ["Wij zien", "Wij niet zien"].map((start) => ({
            text: `${start} ${l}.`,
            translation: `We see ${l}.`,
            target: [start.length + 1, start.length + 1 + l.length],
            source: "tatoeba",
          })),
        ]),
      ),
  } as never;

  it("another example changes no card", async () => {
    // Only a sentence with a blank has another example, so huis has passed Build and is at Write.
    const built = (at: number) => answered("huis", at, { skill: "form", kind: "scramble" });
    const events = [...usedApp(), ...KNOWN, due(), built(DAY0 - 3 * DAY), built(DAY0 - 2 * DAY)];
    const kit = await setup({ events, practice: { data: twoSentences } });
    const before = [await cardsOf(kit), await reviewsOf(kit)];
    // Without a voice, or Write is a dictation, which has no blank either.
    const asked = { places: placesOf(1), words: WORDS, plan };
    const [ex] = await kit.practice.sentenceLesson(asked, { noVoice: true });
    await answer(kit, ex!);
    const more = await kit.practice.anotherExample(ex!);
    expect(more).toMatchObject({ key: "huis" });
    for (const of of ["cardId", "startsCard"]) expect(more).not.toHaveProperty(of);
    await answer(kit, more!, false);
    expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
  });

  it("the same place answered on two devices changes no card on either", async () => {
    const a = await dueSetup({ deviceId: "a" });
    const b = await todaySetup({ starter: [], deviceId: "b", practice: {} });
    await sync(a, b);
    const before = [await cardsOf(a), await reviewsOf(a)];
    for (const [kit, correct] of [
      [a, true],
      [b, false],
    ] as const) {
      const [ex] = await lessonOf(kit, 1);
      expect(ex).toMatchObject({ key: "huis", planRefs: ["s:0"] });
      await answer(kit, ex!, correct);
    }
    await sync(a, b);
    for (const kit of [a, b]) {
      expect(await kit.repo.practiceAnswers("nl", "huis")).toHaveLength(2);
      expect([await cardsOf(kit), await reviewsOf(kit)]).toEqual(before);
    }
  });

  it("an answer that 0.5.2 kept for a due card still grades it", async () => {
    const kit = await setup();
    const before = await cardsOf(kit);
    const when = { ms: 900, at: AT_9 - 1000 };
    const card = { key: "huis", cardId: 10, askedRung: 2 } as const;
    await kit.practice.again.lessonCard("nl", card, null, true, when);
    expect(await reviewsOf(kit)).toBe(1);
    const after = await cardsOf(kit);
    expect(after.find(([key]) => key === "huis")).not.toEqual(
      before.find(([key]) => key === "huis"),
    );
  });
});
