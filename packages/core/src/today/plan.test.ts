import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { ALL_SKILLS } from "../practice/types.js";
import { MINUTES } from "./minutes.js";
import {
  answerRefs,
  buildDayPlan,
  choosePlan,
  readablePlan,
  reviewRefs,
  type DayPlanInput,
  type DueEntry,
} from "./plan.js";
import { lessonSlots } from "./progress.js";
import { ref } from "./refs.js";
import type { DayPlan, ItemRef } from "./types.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday; local time.
const DAY0 = studyDayStart(new Date(2026, 5, 18, 12).getTime());

/** n cards due one after another, all before DAY0; card ids start at `from`. */
const due = (n: number, from = 0): DueEntry[] =>
  Array.from({ length: n }, (_, i) => ({
    ref: ref.card(from + i),
    key: `c${from + i}`,
    due: DAY0 - DAY + i,
  }));
const named = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const keysOf = (n: number) => named("w", n);
const savedKeys = (n: number) => named("saved", n);
const levelRefs = (n: number) => named("level", n).map(ref.newWord);
const topics = (...fresh: number[]) => ({
  topics: fresh.map((n, i) => ({ topic: `topic${i}`, fresh: n })),
  allMastered: false,
  saved: 0,
});

/** 20 minutes, 30 seconds an exercise and 9 a flashcard, 500 words of the level and nothing else. */
const day = (o: Partial<DayPlanInput> = {}): DayPlanInput => ({
  day: DAY0,
  dayEnd: DAY0 + DAY,
  stop: "A2",
  first: false,
  minutes: 20,
  pace: 30,
  cardPace: 9,
  able: { due: new Set(), spare: 0 },
  looked: [],
  lessonSize: 10,
  cardKeys: new Set(),
  cards: [],
  items: [],
  knownChecks: [],
  savedLevel: [],
  saved: [],
  level: named("level", 500),
  tapped: [],
  grammar: topics(),
  away: null,
  ...o,
});
const words = (p: DayPlan) => p.steps.find((s) => s.kind === "words")?.items ?? [];
const ofKind = (p: DayPlan, kind: string) => words(p).filter((r) => r.startsWith(`${kind}:`));
/** Cards, new words and known checks of the words step. */
const kinds = (p: DayPlan) => ["c", "n", "k"].map((k) => ofKind(p, k).length);
const newKeys = (p: DayPlan) => ofKind(p, "n").map((r) => r.slice(2));

describe("buildDayPlan", () => {
  it("the first day is 10 new words at every setting", () => {
    for (const minutes of MINUTES) {
      const p = buildDayPlan(day({ first: true, minutes, grammar: { ...topics(90), saved: 4 } }));
      expect(p).toEqual({
        day: DAY0,
        dayEnd: DAY0 + DAY,
        stop: "A2",
        minutes,
        pace: 30,
        // A new word takes longer than the 9 s that a flashcard starts at.
        cardPace: 24,
        steps: [{ kind: "words", items: levelRefs(10) }],
        spread: 0,
        grammarSaved: 0,
      });
    }
  });
  it("the first day takes saved words when the level has too few", () => {
    const p = buildDayPlan(day({ first: true, level: named("level", 4), saved: savedKeys(30) }));
    expect(newKeys(p)).toEqual([...named("level", 4), ...savedKeys(6)]);
    expect(buildDayPlan(day({ first: true, level: [] })).steps).toEqual([]);
    // Then the words that come last, then cards that are no word.
    const last = { first: true, level: named("level", 2), saved: savedKeys(3), cards: due(4) };
    const full = buildDayPlan(day({ ...last, tapped: named("deck", 2) }));
    expect(newKeys(full)).toEqual([...named("level", 2), ...savedKeys(3), ...named("deck", 2)]);
    expect(kinds(full)).toEqual([3, 7, 0]);
  });
  it("a normal day at 20 minutes: 22 cards, 10 new words, 8 grammar", () => {
    const p = buildDayPlan(day({ cards: due(22), grammar: topics(90) }));
    expect([p.steps.map((s) => s.items.length), kinds(p), p.spread, p.grammarSaved]).toEqual([
      [32, 8],
      [22, 10, 0],
      0,
      2,
    ]);
    expect(p.steps[1]).toEqual({
      kind: "grammar",
      topic: "topic0",
      items: Array.from({ length: 8 }, (_, i) => ref.grammar("topic0", i)),
    });
    expect([p.minutes, p.pace]).toEqual([20, 30]);
  });
  it("grammar saved from the last plan makes a second lesson on another topic", () => {
    const p = buildDayPlan(day({ cards: due(300), grammar: { ...topics(90, 90), saved: 4 } }));
    expect(p.steps.map((s) => [s.topic, s.items.length])).toEqual([
      [undefined, 86],
      ["topic0", 8],
      ["topic1", 6],
    ]);
    expect(p.grammarSaved).toBe(0);
  });
  it("with every topic Mastered grammar is about 1 item in 12", () => {
    const g = { ...topics(90), allMastered: true };
    const first = buildDayPlan(day({ cards: due(300), grammar: g }));
    expect([first.steps.length, first.grammarSaved]).toEqual([1, 3]);
    const next = buildDayPlan(day({ cards: due(300), grammar: { ...g, saved: 3 } }));
    expect(next.steps.map((s) => s.items.length)).toEqual([113, 6]);
  });
  it("300 due after a break: 96 old and 10 new", () => {
    const p = buildDayPlan(day({ cards: due(300), grammar: topics(90), away: { days: 16 } }));
    expect([kinds(p), p.spread, p.away]).toEqual([[96, 10, 0], 204, { days: 16 }]);
    expect(words(p)).toContain(ref.card(95));
    expect(words(p)).not.toContain(ref.card(96));
  });
  it("away 2 days is no day back", () => {
    const o = { cards: due(300), grammar: topics(90) };
    const p = buildDayPlan(day({ ...o, away: { days: 2 } }));
    expect(p).toEqual(buildDayPlan(day(o)));
    expect(p).not.toHaveProperty("away");
  });
  it("the list never passes the minutes, but for the 3 new words and a minute beside the grammar", () => {
    for (const minutes of MINUTES) {
      for (const pace of [15, 30, 60]) {
        for (const cardPace of [3, 9, 60]) {
          for (const n of [0, 5, 40, 500]) {
            for (const saved of [0, 4]) {
              const cards = due(n);
              const p = buildDayPlan(
                day({
                  ...{ minutes, pace, cardPace, cards },
                  able: known(cards, 5),
                  knownChecks: keysOf(300),
                  grammar: { ...topics(90, 90, 90, 90, 90, 90, 90), saved },
                }),
              );
              const all = p.steps.flatMap((s) => s.items);
              expect(new Set(all).size).toBe(all.length);
              const grammar = p.steps.reduce((g, s) => g + (s.topic ? s.items.length : 0), 0);
              const seconds = words(p).length * cardPace + sentences(p).length * pace;
              const room = Math.max(minutes * 60 - grammar * pace, 60, 3 * cardPace);
              expect(seconds).toBeLessThanOrEqual(room + pace / 2);
            }
          }
        }
      }
    }
  });
  it("a grammar lesson that fills the smallest day leaves a minute of cards, 3 of them new", () => {
    const p = buildDayPlan(
      day({
        minutes: 5,
        pace: 60,
        cards: due(9),
        knownChecks: keysOf(3),
        grammar: { ...topics(90), saved: 4 },
      }),
    );
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([
      ["words", 5],
      ["grammar", 5],
    ]);
    expect([kinds(p), p.spread, p.grammarSaved]).toEqual([[1, 3, 1], 8, 0]);
  });
  it("with one word due, new words take at most half of the minutes", () => {
    expect(kinds(buildDayPlan(day({ cards: due(1), grammar: topics(90) })))).toEqual([1, 10, 0]);
  });
  it("between few and half of the minutes, new words take the room the due words leave", () => {
    const slow = day({ cardPace: 20, cards: due(41), grammar: topics(90) });
    expect(kinds(buildDayPlan(slow))).toEqual([41, 7, 0]);
    const long = { minutes: 45 as const, cards: due(83), grammar: topics(90, 90, 90) };
    expect(kinds(buildDayPlan(day({ ...long, cardPace: 20 })))).toEqual([83, 17, 0]);
  });
  it("no sentences: the time goes to words and nothing is saved", () => {
    const p = buildDayPlan(day({ cards: due(300), grammar: topics(4) }));
    expect([p.steps.map((s) => s.kind), kinds(p), p.grammarSaved]).toEqual([
      ["words"],
      [123, 10, 0],
      0,
    ]);
  });
  it("only grammar left: the list is the grammar lesson", () => {
    const p = buildDayPlan(day({ level: [], grammar: topics(90) }));
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([["grammar", 8]]);
  });
  it("nothing left gives a plan without steps", () => {
    expect(buildDayPlan(day({ level: [] })).steps).toEqual([]);
  });
  it("due words take the places when there are no new words", () => {
    expect(kinds(buildDayPlan(day({ cards: due(300), level: [] })))).toEqual([133, 0, 0]);
  });
  it("saved words of the level come first and fill the level's 3 places", () => {
    const o = { cards: due(22), saved: savedKeys(80), grammar: topics(90) };
    const mine = (n: number) => newKeys(buildDayPlan(day({ ...o, savedLevel: named("mine", n) })));
    expect(mine(0)).toEqual([...savedKeys(7), ...named("level", 3)]);
    expect(mine(2)).toEqual([...named("mine", 2), ...savedKeys(7), "level0"]);
    expect(mine(5)).toEqual([...named("mine", 5), ...savedKeys(5)]);
    expect(mine(40)).toEqual(named("mine", 10));
    const alone = buildDayPlan(day({ ...o, saved: [], savedLevel: named("mine", 2) }));
    expect(newKeys(alone)).toEqual([...named("mine", 2), ...named("level", 8)]);
  });

  it("saved words of the level come first on the first day too", () => {
    const p = buildDayPlan(day({ first: true, savedLevel: named("mine", 2), saved: savedKeys(9) }));
    expect(newKeys(p)).toEqual([...named("mine", 2), ...named("level", 8)]);
  });

  it("7 saved and 3 of the level, and an empty place goes to the other side", () => {
    const p = buildDayPlan(day({ cards: due(22), saved: savedKeys(80), grammar: topics(90) }));
    expect(newKeys(p)).toEqual([...savedKeys(7), ...named("level", 3)]);
    const few = buildDayPlan(day({ cards: due(22), saved: savedKeys(2), grammar: topics(90) }));
    expect(newKeys(few)).toEqual([...savedKeys(2), ...named("level", 8)]);
    const none = buildDayPlan(
      day({ cards: due(22), saved: savedKeys(80), level: ["level0"], grammar: topics(90) }),
    );
    expect(newKeys(none)).toEqual([...savedKeys(9), "level0"]);
  });
  it("tapped words come last, when both sides are used up", () => {
    const o = { cards: due(22), level: ["level0"], tapped: named("tapped", 50) };
    const p = buildDayPlan(day({ ...o, saved: savedKeys(2), grammar: topics(90) }));
    expect(newKeys(p)).toEqual([...savedKeys(2), "level0", ...named("tapped", 7)]);
  });
  it("a word that is checked today is on the list once, and waits with its card or exercise", () => {
    const cards = [{ ref: ref.card(1), key: "w0", due: DAY0 - DAY }, ...due(3, 10)];
    const items = ["recall" as const, "recognition" as const].map((skill) => ({
      ref: ref.item("w1", skill),
      key: "w1",
      due: DAY0 - DAY,
    }));
    const p = buildDayPlan(day({ cards, items, knownChecks: keysOf(2) }));
    expect(ofKind(p, "k")).toEqual([ref.known("w0"), ref.known("w1")]);
    expect(ofKind(p, "c")).toEqual([10, 11, 12].map(ref.card));
    expect(ofKind(p, "x")).toEqual([]);
    expect(p.spread).toBe(3);
    // A check that has to wait for another day keeps no due word off the list.
    const full = buildDayPlan(
      day({ minutes: 5, cardPace: 30, cards, knownChecks: ["a", "b", "w0"] }),
    );
    expect(ofKind(full, "k")).toEqual([ref.known("a"), ref.known("b")]);
    expect(ofKind(full, "c")).toContain(ref.card(1));
  });
  it("300 checks: 10 today, 3 of them first", () => {
    const items = words(buildDayPlan(day({ cards: due(100), knownChecks: keysOf(300) })));
    expect(items.slice(0, 4)).toEqual([...keysOf(3).map(ref.known), ref.card(0)]);
    expect(items.filter((r) => r.startsWith("k:"))).toEqual(keysOf(10).map(ref.known));
    expect(items.at(-1)).toBe(ref.known("w9"));
  });
  it("checks take at most a quarter of a small day", () => {
    const p = buildDayPlan(
      day({ minutes: 5, cardPace: 30, cards: due(100), knownChecks: keysOf(300) }),
    );
    expect(kinds(p)).toEqual([5, 3, 2]);
  });
  it("items of card words are retired", () => {
    const p = buildDayPlan(
      day({
        level: [],
        cardKeys: new Set(["fiets"]),
        items: [{ ref: ref.item("fiets", "recall"), key: "fiets", due: DAY0 - 9 * DAY }],
      }),
    );
    expect([p.steps, p.spread]).toEqual([[], 0]);
  });
  it("an item of a word without a card joins Your words", () => {
    const item = { ref: ref.item("oud", "recall"), key: "oud", due: DAY0 };
    const p = buildDayPlan(day({ level: [], cards: due(2), items: [item] }));
    expect(p.steps.map((s) => s.kind)).toEqual(["words"]);
    expect(words(p)).toContain(item.ref);
  });
  it("orders cards and items by due date, then by ref", () => {
    const at = (r: string, key: string, days: number) => ({ ref: r, key, due: DAY0 - days * DAY });
    const p = buildDayPlan(
      day({
        level: [],
        cards: [at(ref.card(2), "b", 1), at(ref.card(1), "a", 1)],
        items: [at(ref.item("oud", "recall"), "oud", 3)],
      }),
    );
    expect(words(p)).toEqual([ref.item("oud", "recall"), ref.card(1), ref.card(2)]);
  });
});

/** Which of `cards` were remembered on a day before. */
const known = (cards: readonly DueEntry[], spare = 0) => ({
  due: new Set(cards.map((e) => e.key)),
  spare,
});
const sentences = (p: DayPlan) => p.steps.find((s) => s.kind === "sentences")?.items ?? [];

describe("the day of flashcards and one lesson", () => {
  const full = { cards: due(200), able: known(due(200)), grammar: topics(90) };

  it("a day with more due than fits: 76 cards, 9 new words, 6 sentences and the grammar", () => {
    const p = buildDayPlan(day(full));
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([
      ["words", 85],
      ["sentences", 6],
      ["grammar", 8],
    ]);
    expect([kinds(p), sentences(p), p.spread]).toEqual([
      [76, 9, 0],
      ["s:0", "s:1", "s:2", "s:3", "s:4", "s:5"],
      124,
    ]);
    expect([p.pace, p.cardPace]).toEqual([30, 9]);
  });
  it("few words that can have a sentence leave their time to the cards", () => {
    const p = buildDayPlan(day({ ...full, able: { due: new Set(), spare: 2 } }));
    expect([words(p).length, sentences(p).length]).toEqual([100, 2]);
    const none = buildDayPlan(day({ ...full, able: known([]) }));
    expect([words(none).length, sentences(none).length]).toEqual([106, 0]);
  });
  it("one in ten due words is counted as forgotten", () => {
    const cards = due(4);
    const p = buildDayPlan(day({ cards, able: known(cards), grammar: topics(90) }));
    expect([kinds(p), sentences(p).length]).toEqual([[4, 10, 0], 4]);
    const more = due(20);
    const q = buildDayPlan(day({ cards: more, able: known(more), level: [] }));
    expect(sentences(q)).toHaveLength(18);
  });
  it("the time that the cards leave goes to sentences with words that are not due", () => {
    const p = buildDayPlan(
      day({ cards: due(20), able: { due: new Set(), spare: 100 }, grammar: topics(90) }),
    );
    // 960 seconds of words, 30 cards of 9 and 23 sentences of 30.
    expect([kinds(p), sentences(p).length]).toEqual([[20, 10, 0], 23]);
  });
  it("nothing due: 30 new words", () => {
    expect(kinds(buildDayPlan(day({ grammar: topics(90) })))).toEqual([0, 30, 0]);
  });
  it("no new word and nothing due: only sentences", () => {
    const p = buildDayPlan(day({ level: [], able: { due: new Set(), spare: 3 } }));
    expect(p.steps.map((s) => [s.kind, s.items.length])).toEqual([["sentences", 3]]);
    expect(buildDayPlan(day({ level: [] })).steps).toEqual([]);
  });
  it("no new words left: only cards", () => {
    expect(kinds(buildDayPlan(day({ ...full, level: [] })))).toEqual([85, 0, 0]);
  });
  it("at least 3 new words with a pile, at every setting and speed, and after days away", () => {
    for (const minutes of MINUTES)
      for (const pace of [15, 30, 60])
        for (const cardPace of [3, 9, 60])
          for (const away of [null, { days: 14 }]) {
            const p = buildDayPlan(day({ ...full, minutes, pace, cardPace, away }));
            expect(kinds(p)[1]).toBeGreaterThanOrEqual(3);
          }
  });
  it("new words are at most about half of the minutes while words are due", () => {
    const cards = due(400);
    const most = [3, 5, 8, 10, 15, 23];
    for (const [i, minutes] of MINUTES.entries())
      for (const cardPace of [3, 5, 9])
        for (const able of [known(cards), known([])])
          for (const grammar of [topics(), topics(90, 90)]) {
            const p = buildDayPlan(day({ minutes, cardPace, cards, able, grammar }));
            const fresh = kinds(p)[1]!;
            expect(fresh).toBeGreaterThanOrEqual(3);
            expect(fresh).toBeLessThanOrEqual(most[i]!);
            // The places that new words leave go to due cards.
            expect(kinds(p)[0]).toBe(words(p).length - fresh);
          }
  });
  // Not run here: at 5 minutes a day that saved-up grammar fills is over too, as the words keep
  // 60 seconds. `saved` is 0 below.
  it("the minutes hold, but for the 3 new words", () => {
    for (const minutes of MINUTES)
      for (const pace of [15, 30, 60])
        for (const cardPace of [3, 9, 20, 60])
          for (const n of [0, 5, 40, 500])
            for (const spare of [0, 3, 500]) {
              const cards = due(n);
              const p = buildDayPlan(
                day({
                  minutes,
                  pace,
                  cardPace,
                  cards,
                  able: known(cards, spare),
                  knownChecks: keysOf(300),
                  grammar: topics(90, 90, 90),
                }),
              );
              const all = p.steps.flatMap((s) => s.items);
              expect(new Set(all).size).toBe(all.length);
              const flash = words(p).length;
              if (flash <= 3) continue;
              const seconds = flash * cardPace + (all.length - flash) * pace;
              // The count of sentences is rounded, so half a sentence can be over.
              expect(seconds).toBeLessThanOrEqual(minutes * 60 + pace / 2);
            }
  });
  it("a due word that nothing could ask on the last day goes behind the others", () => {
    const cards = due(60).map((e, i) => (i < 30 ? { ...e, passed: true as const } : e));
    const rest = cards.slice(30).map((e) => e.ref);
    const kept = ofKind(buildDayPlan(day({ minutes: 5, cards })), "c");
    expect(kept.length).toBeGreaterThan(5);
    expect(kept).toEqual(rest.slice(0, kept.length));
    // It still comes when there is room.
    expect(kinds(buildDayPlan(day({ cards: cards.slice(20, 40) })))[0]).toBe(20);
  });
  it("the first day is 10 new words and no lesson", () => {
    const p = buildDayPlan(day({ first: true, grammar: topics(90) }));
    expect(p.steps).toEqual([{ kind: "words", items: levelRefs(10) }]);
    expect(p.cardPace).toBe(24);
  });
  it("after 14 days: 3 to 10 new words, and the best known cards first", () => {
    const cards = due(200).map((e, i) => ({ ...e, recall: ((i * 37) % 100) / 100 }));
    const p = buildDayPlan(day({ ...full, cards, away: { days: 14 } }));
    const fresh = kinds(p)[1]!;
    expect(fresh).toBeGreaterThanOrEqual(3);
    expect(fresh).toBeLessThanOrEqual(10);
    const today = cards.slice(0, kinds(p)[0]);
    const best = [...today].sort((a, b) => b.recall - a.recall).slice(0, 10);
    expect(words(p).slice(0, 10)).toEqual(best.map((e) => e.ref));
    expect(p.away).toEqual({ days: 14 });
  });
  it("at most 10 checks, 3 of them first", () => {
    const p = buildDayPlan(day({ ...full, knownChecks: keysOf(300) }));
    expect(ofKind(p, "k")).toEqual(keysOf(10).map(ref.known));
    expect(words(p).slice(0, 4)).toEqual([...keysOf(3).map(ref.known), ref.card(0)]);
  });
  it("checks take at most a quarter of the flashcards", () => {
    for (const minutes of MINUTES)
      for (const cardPace of [9, 30, 60]) {
        const p = buildDayPlan(day({ ...full, minutes, cardPace, knownChecks: keysOf(300) }));
        const checks = ofKind(p, "k").length;
        expect(checks).toBe(Math.min(10, Math.floor(words(p).length / 4)));
      }
  });
  it("saved words of the level first, and 3 in 10 for the level", () => {
    const o = { cards: due(200), saved: savedKeys(80), minutes: 45 as const, pace: 60 };
    const mine = (n: number) => newKeys(buildDayPlan(day({ ...o, savedLevel: named("mine", n) })));
    const n = mine(0).length;
    expect(n).toBeGreaterThan(9);
    const level = Math.round(0.3 * n);
    expect(mine(0)).toEqual([...savedKeys(n - level), ...named("level", level)]);
    expect(mine(2)).toEqual([
      ...named("mine", 2),
      ...savedKeys(n - level),
      ...named("level", level - 2),
    ]);
  });
  it("is the same for every order of the due cards", () => {
    const back = { ...full, cards: [...full.cards].reverse() };
    expect(buildDayPlan(day(back))).toEqual(buildDayPlan(day(full)));
  });

  describe("words looked up in a lesson", () => {
    const o = { cards: due(200), grammar: topics(90) };
    const looked = (keys: string[], more: Partial<DayPlanInput> = {}) =>
      buildDayPlan(day({ ...o, ...more, looked: keys }));

    it("come first among the new words, wherever they stood", () => {
      const lists = { savedLevel: ["mine"], saved: savedKeys(20), tapped: named("tapped", 30) };
      for (const key of ["tapped29", "saved19", "level400", "mine"])
        expect(newKeys(looked([key], lists))[0]).toBe(key);
      expect(newKeys(looked(["tapped29", "level400"], lists)).slice(0, 3)).toEqual([
        "tapped29",
        "level400",
        "mine",
      ]);
    });
    it("a due card of one comes first in the step, also one that would have waited", () => {
      const p = looked(["c150"], { knownChecks: keysOf(5) });
      expect(words(p).slice(0, 2)).toEqual([ref.card(150), ref.known("w0")]);
      expect(words(p)).toHaveLength(106);
      const away = looked(["c50"], { away: { days: 14 } });
      expect(words(away)[0]).toBe(ref.card(50));
    });
    it("a word that is not due and not new is not in the list", () => {
      expect(looked(["huis"])).toEqual(looked([]));
    });
    it("all come today, also saved ones at 5 minutes with a pile", () => {
      const keys = ["saved40", "saved41", "saved42"];
      const p = looked(keys, { minutes: 5, saved: savedKeys(80) });
      expect(newKeys(p)).toEqual(keys);
    });
    it("go first, and 3 in 10 of the places left are for the level", () => {
      const lists = { saved: savedKeys(80), cards: due(20), able: known([], 9) };
      // 10 new words: 3 for the level, 7 for the saved words.
      const keys = newKeys(looked(["level400", "saved50"], lists));
      expect(keys).toEqual(["level400", "saved50", ...savedKeys(6), "level0", "level1"]);
      const many = newKeys(looked(named("tapped", 20), { ...lists, tapped: named("tapped", 30) }));
      expect(many).toEqual(named("tapped", 10));
      // 10 new words, 5 looked up: of the 5 places left, 2 are for the level.
      const half = newKeys(looked(named("tapped", 5), { ...lists, tapped: named("tapped", 30) }));
      expect(half).toEqual([...named("tapped", 5), ...savedKeys(3), "level0", "level1"]);
      const alone = { ...lists, level: [], saved: [], tapped: named("tapped", 30) };
      expect(newKeys(looked(named("tapped", 20), alone))).toEqual(named("tapped", 10));
    });
  });

  it("0.5.2 reads the words and the grammar of the list, and leaves the sentences out", () => {
    const p = buildDayPlan(day({ ...full, knownChecks: ["kat"] }));
    // `isItemRef` of 0.5.2 for the kinds in this list.
    const reads = (r: string) => /^(c:\d+|[nk]:.+|g:[^:]+:\d+)$/.test(r);
    const steps = p.steps
      .map((s) => ({ ...s, items: s.items.filter(reads) }))
      .filter((s) => s.items.length > 0);
    expect(steps).toEqual([p.steps[0], p.steps[2]]);
    expect(readablePlan(p)).toEqual(p);
  });
});

describe("the first lesson of a day back", () => {
  // Recall 0 to 0.99 in no order of due dates. Cards after the 96 of today have the highest.
  const cards = due(300).map((e, i) => ({ ...e, recall: i < 96 ? ((i * 37) % 100) / 100 : 0.995 }));
  const back = { grammar: topics(90), away: { days: 90 } };
  const best = (n: number) =>
    cards
      .slice(0, 96)
      .sort((a, b) => b.recall - a.recall)
      .slice(0, n)
      .map((e) => e.ref);

  it("holds the cards of today the learner most likely still knows, and the list stays the same", () => {
    const p = buildDayPlan(day({ ...back, cards }));
    const first = lessonSlots(p, 10)[0]!.refs;
    expect(first).toEqual(best(10));
    const others = due(96).map((e) => e.ref);
    expect(ofKind(p, "c").slice(10)).toEqual(others.filter((r) => !first.includes(r)));
    const byDue = buildDayPlan(day({ ...back, cards: due(300) }));
    expect(words(byDue).slice(0, 96)).toEqual(others);
    expect([...words(p)].sort()).toEqual([...words(byDue)].sort());
  });
  it("follows the lesson size, and the checks keep their 3 places", () => {
    const five = buildDayPlan(day({ ...back, cards, lessonSize: 5 }));
    expect(lessonSlots(five, 5)[0]!.refs).toEqual(best(5));
    expect(words(five)[5]).toBe(due(96).find((e) => !best(5).includes(e.ref))!.ref);
    const checked = buildDayPlan(day({ ...back, cards, knownChecks: keysOf(3) }));
    const first = lessonSlots(checked, 10)[0]!.refs;
    expect(first.slice(0, 3)).toEqual(keysOf(3).map(ref.known));
    const today = new Set(ofKind(checked, "c"));
    const known = cards.filter((e) => today.has(e.ref)).sort((a, b) => b.recall - a.recall);
    expect(first.slice(3)).toEqual(known.slice(0, 7).map((e) => e.ref));
  });
  it("a card without a recall comes after those with one", () => {
    const some = due(300).map((e, i) => (i === 20 ? { ...e, recall: 0.1 } : e));
    const p = buildDayPlan(day({ ...back, cards: some }));
    expect(words(p).slice(0, 3)).toEqual([ref.card(20), ref.card(0), ref.card(1)]);
  });
  it("is the same for every order of the input, with equal recalls too", () => {
    const equal = cards.map((e) => ({ ...e, recall: 0.5 }));
    for (const list of [cards, equal]) {
      expect(buildDayPlan(day({ ...back, cards: [...list].reverse() }))).toEqual(
        buildDayPlan(day({ ...back, cards: list })),
      );
    }
  });
  it("a normal day keeps the order of the due dates", () => {
    const p = buildDayPlan(day({ grammar: topics(90), cards }));
    expect(p).toEqual(buildDayPlan(day({ grammar: topics(90), cards: due(300) })));
  });
});

describe("choosePlan", () => {
  const plan = (hlc: string, items: ItemRef[], day = DAY0) => ({
    hlc,
    plan: {
      day,
      dayEnd: day + DAY,
      stop: "A2",
      minutes: 20,
      pace: 30,
      steps: [{ kind: "words", items }],
      spread: 0,
      grammarSaved: 0,
    } as DayPlan,
  });
  const answer = (hlc: string, refs: ItemRef[], at = DAY0 + HOUR) => ({ hlc, at, refs });
  const [k1, k2, k3] = [ref.card(1), ref.card(2), ref.card(3)];
  const A = plan("1", [k1]);
  const B = plan("3", [k1, k2]);

  const orders = <T>(list: readonly T[]): T[][] =>
    list.length < 2
      ? [[...list]]
      : list.flatMap((x, i) =>
          orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]),
        );
  type Plan = ReturnType<typeof plan>;
  /** The hlc of the plan chosen, the same for every order of the plans and answers. */
  const chosen = (plans: Plan[], answers: ReturnType<typeof answer>[] = []) => {
    const all = orders(plans).flatMap((p) => orders(answers).map((a) => choosePlan(p, a)?.hlc));
    expect(new Set(all).size).toBe(1);
    return all[0];
  };

  it("the newest plan wins while nothing is answered", () => {
    expect(chosen([A, B])).toBe("3");
  });
  it("a late plan that holds a word answered before the day's plan was made changes nothing", () => {
    const late = plan("5", [k3]);
    expect(chosen([B, late], [answer("2", [k3]), answer("4", [k2])])).toBe("3");
    expect(chosen([A, B, late], [answer("2", [k3]), answer("4", [k2])])).toBe("3");
  });
  it("a plan without the answer's ref does not replace the plan the answer belongs to", () => {
    expect(chosen([A, plan("2", [k3])], [answer("4", [k1])])).toBe("1");
  });
  it("of two plans that hold the answer's ref, the newer one older than the answer wins", () => {
    expect(chosen([A, B], [answer("4", [k1])])).toBe("3");
    expect(chosen([A, B, plan("5", [k1])], [answer("4", [k1])])).toBe("3");
  });
  it("an answer older than every plan leaves the newest plan", () => {
    expect(chosen([A, B], [answer("0", [k1, k2])])).toBe("3");
  });
  it("of two answers to two plans, the earlier one decides", () => {
    const other = plan("2", [k3]);
    expect(chosen([A, other], [answer("4", [k1]), answer("5", [k3])])).toBe("1");
    expect(chosen([A, other], [answer("5", [k1]), answer("4", [k3])])).toBe("2");
  });
  it("an answer to nothing planned, or outside the plan's day, changes nothing", () => {
    expect(chosen([A, B], [answer("2", [k3])])).toBe("3");
    expect(chosen([A, B], [answer("2", [k1], DAY0 - 1)])).toBe("3");
    expect(chosen([A, B], [answer("2", [k1], DAY0 + DAY)])).toBe("3");
  });
  it("of plans for windows that start at other times, one with an answer goes first", () => {
    // Two time zones: the west's day starts 6 hours later. Made offline, on two devices.
    const east = plan("1", [k1, k3], DAY0 - 6 * HOUR);
    const west = plan("2", [k2, k3], DAY0);
    const lateEast = plan("3", [k1, k3], DAY0 - 6 * HOUR);
    expect(chosen([east, west])).toBe("2");
    expect(chosen([lateEast, west])).toBe("2");
    expect(chosen([east, west], [answer("4", [k1])])).toBe("1");
    expect(chosen([east, west], [answer("4", [k1]), answer("5", [k2])])).toBe("1");
    expect(chosen([east, west], [answer("4", [k2]), answer("5", [k1])])).toBe("2");
    // An answer to what both have speaks for the latest day.
    expect(chosen([lateEast, west], [answer("4", [k3])])).toBe("2");
  });
  it("no plan stored gives none", () => expect(choosePlan([], [])).toBeNull());
});

describe("readablePlan", () => {
  it("leaves out refs this app cannot read, and a step with none left", () => {
    const p: DayPlan = {
      day: DAY0,
      dayEnd: DAY0 + DAY,
      stop: "A2",
      minutes: 20,
      pace: 30,
      steps: [
        { kind: "words", items: [ref.card(1), "q:new-kind", "c:x"] },
        { kind: "grammar", items: ["q:1"], topic: "prepositions" },
      ],
      spread: 0,
      grammarSaved: 0,
    };
    expect(readablePlan(p)).toEqual({ ...p, steps: [{ kind: "words", items: [ref.card(1)] }] });
  });
});

describe("refs an answer or a review does", () => {
  it("an answer does its item, its word's refs and the refs it carries", () => {
    expect(answerRefs({ key: "kat", skill: "recall", planRefs: ["g:prepositions:0"] })).toEqual([
      ref.item("kat", "recall"),
      ref.newWord("kat"),
      ref.known("kat"),
      "g:prepositions:0",
    ]);
  });
  it("a grammar topic answer does only the refs it carries", () => {
    const topic = { key: "kat", skill: "recall", fromTopic: true } as const;
    expect(answerRefs({ ...topic, planRefs: ["g:prepositions:0"] })).toEqual(["g:prepositions:0"]);
    expect(answerRefs(topic)).toEqual([]);
  });
  it("a review does its card and its word's items, and the new word when it was new", () => {
    const items = ALL_SKILLS.map((s) => ref.item("kat", s));
    expect(reviewRefs({ cardId: 1, key: "kat", first: false })).toEqual([ref.card(1), ...items]);
    expect(reviewRefs({ cardId: 1, key: "kat", first: true })).toEqual([
      ref.card(1),
      ...items,
      ref.newWord("kat"),
    ]);
    expect(reviewRefs({ cardId: 1, key: null, first: true })).toEqual([ref.card(1)]);
  });
});
