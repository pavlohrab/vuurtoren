import { describe, expect, it } from "vitest";
import type { CardSchedule } from "../native/types.js";
import { ref } from "./refs.js";
import { LEARN_AHEAD_MS, refsInStep } from "./steps.js";
import type { DayPlan, ItemRef } from "./types.js";

const MINUTE = 60_000;
const DAY = new Date(2026, 11, 28, 4).getTime();
const NOON = DAY + 8 * 60 * MINUTE;

const planOf = (...items: ItemRef[]): DayPlan => ({
  day: DAY,
  dayEnd: DAY + 1440 * MINUTE,
  stop: "A2",
  minutes: 20,
  pace: 30,
  steps: [{ kind: "words", items }],
  spread: 0,
  grammarSaved: 0,
});
/** A card answered at noon that is on a learning step of `minutes`. */
const step = (minutes: number, more: Partial<CardSchedule> = {}): CardSchedule => ({
  ...{ state: 1, due: NOON + minutes * MINUTE, lastReview: NOON, learningSteps: 1 },
  ...{ stability: 2, difficulty: 5, scheduledDays: 0, reps: 1, lapses: 0 },
  ...more,
});
/** Whether the plan's card 1 of `huis` counts as in a step. */
const inStep = (schedule?: CardSchedule, o: { suspended?: boolean; via?: true } = {}) => {
  const card = { id: 1, key: "huis", suspended: o.suspended ?? false };
  return refsInStep(
    planOf(ref.card(1)),
    [{ ...card, ...(schedule && { schedule }) }],
    new Set(o.via ? [] : [1]),
  ).has(ref.card(1));
};

describe("the items whose card is in a step", () => {
  it("are the ones that come back within the day, new or missed", () => {
    expect(inStep(step(10))).toBe(true);
    expect(inStep(step(10, { state: 3 }))).toBe(true);
    expect(inStep(step(10, { state: 2 }))).toBe(false);
    expect(inStep()).toBe(false);
  });

  it("are due before the day ends, and answered in it", () => {
    const { dayEnd } = planOf();
    const lastReview = dayEnd - 5 * MINUTE;
    expect(inStep(step(0, { lastReview, due: dayEnd - 1 }))).toBe(true);
    expect(inStep(step(0, { lastReview, due: dayEnd }))).toBe(false);
    expect(inStep(step(0, { lastReview: DAY - MINUTE, due: DAY + 9 * MINUTE }))).toBe(false);
  });

  it("are on a step of 20 minutes at most", () => {
    expect(LEARN_AHEAD_MS).toBe(20 * MINUTE);
    expect([inStep(step(20)), inStep(step(25))]).toEqual([true, false]);
  });

  it("leave out a card on hold and one answered outside Review", () => {
    expect(inStep(step(10), { suspended: true })).toBe(false);
    expect(inStep(step(10), { via: true })).toBe(false);
  });

  it("go by the card for a due card, and by the word for the others", () => {
    const words = ["huis", "kat"].flatMap((key) => [
      ref.newWord(key),
      ref.known(key),
      ref.item(key, "recall"),
    ]);
    const plan = planOf(ref.card(1), ref.card(2), ref.card(3), ...words);
    const cards = [
      { id: 1, key: "huis", suspended: false, schedule: step(10) },
      { id: 2, key: "huis", suspended: false, schedule: step(3000, { state: 2 }) },
      { id: 3, key: null, suspended: false, schedule: step(1) },
      { id: 4, key: "kat", suspended: false },
    ];
    expect([...refsInStep(plan, cards, new Set([1, 2, 3]))]).toEqual([
      ref.card(1),
      ref.card(3),
      ...words.slice(0, 3),
    ]);
  });

  it("are never places of a sentence or grammar", () => {
    const plan = planOf(ref.sentence(1), ref.grammar("huis", 1));
    const card = { id: 1, key: "huis", suspended: false, schedule: step(10) };
    expect(refsInStep(plan, [card], new Set([1])).size).toBe(0);
  });
});
