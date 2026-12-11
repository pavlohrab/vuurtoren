import { describe, expect, it } from "vitest";
import type { CardInfo } from "./client.js";
import { cardMemory, noteMemory, presetDecay } from "./memory.js";

const card = (p: Partial<CardInfo>): CardInfo => ({
  cardId: 1,
  note: 1,
  deckName: "d",
  modelName: "m",
  interval: 0,
  type: 2,
  queue: 2,
  reps: 1,
  lapses: 0,
  ...p,
});

describe("cardMemory", () => {
  it("maps new, learning and review cards", () => {
    expect(cardMemory(card({ type: 0 }))).toEqual({ intervalDays: 0, isNew: true });
    expect(cardMemory(card({ type: 1, interval: -600 })).intervalDays).toBeCloseTo(600 / 86400);
    expect(cardMemory(card({ interval: 30 }))).toEqual({ intervalDays: 30 });
    expect(cardMemory(card({ type: 1, interval: 0 })).intervalDays).toBe(0.01);
  });

  it("attaches last review time and FSRS stability", () => {
    const m = cardMemory(card({ cardId: 7, interval: 10 }), {
      lastReviewMs: new Map([[7, 1234]]),
      fsrs: new Map([[7, { difficulty: 4, stabilityDays: 15 }]]),
    });
    expect(m).toEqual({ intervalDays: 10, lastReviewMs: 1234, stabilityDays: 15 });
    expect(cardMemory(card({ cardId: 8, interval: 10 }), { fsrs: new Map([[8, null]]) })).toEqual({
      intervalDays: 10,
    });
  });

  it("attaches the preset's decay to a card with FSRS memory", () => {
    const decayByDeck = new Map([["NL", 0.1542]]);
    const fsrs = new Map([[7, { difficulty: 4, stabilityDays: 15 }]]);
    expect(
      cardMemory(card({ cardId: 7, deckName: "NL", interval: 10 }), { fsrs, decayByDeck }),
    ).toEqual({ intervalDays: 10, stabilityDays: 15, decay: 0.1542 });
    // No FSRS memory: the SM-2 reading has no decay to set.
    expect(cardMemory(card({ cardId: 8, deckName: "NL", interval: 10 }), { decayByDeck })).toEqual({
      intervalDays: 10,
    });
  });

  it("marks suspended cards", () => {
    expect(cardMemory(card({ interval: 40, queue: -1 }))).toEqual({
      intervalDays: 40,
      suspended: true,
    });
  });

  it("takes the strongest card of a note", () => {
    expect(noteMemory([card({ interval: 4 }), card({ interval: 25 }), card({ type: 0 })])).toEqual({
      intervalDays: 25,
    });
    expect(noteMemory([card({ type: 0 })]).isNew).toBe(true);
  });
});

describe("presetDecay", () => {
  const fsrs6 = [...Array.from({ length: 20 }, () => 1), 0.2];

  it("reads w[20] of an FSRS-6 preset", () => {
    expect(presetDecay({ fsrsParams6: fsrs6 })).toBe(0.2);
  });

  it("gives nothing for FSRS-4.5/5 presets, missing or bad configs", () => {
    expect(
      presetDecay({ fsrsWeights: [], fsrsParams5: fsrs6.slice(0, 19), fsrsParams6: [] }),
    ).toBeUndefined();
    expect(presetDecay({ fsrsParams6: [...fsrs6.slice(0, 20), 0] })).toBeUndefined();
    expect(presetDecay(false)).toBeUndefined();
    expect(presetDecay(null)).toBeUndefined();
  });
});
