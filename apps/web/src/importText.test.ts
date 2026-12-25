import { describe, expect, it } from "vitest";
import { dueEachDay, type ImportFacts, importLines, mergedText } from "./importText.js";

const facts = (more: Partial<ImportFacts>): ImportFacts => ({
  total: 3,
  added: 3,
  already: 0,
  reviews: 0,
  suspended: 0,
  resumed: 0,
  merged: 0,
  dueEachDay: null,
  backup: null,
  ...more,
});
const FILE = "Vuurtoren-before-merge-2026-12-22.apkg";
const old = { added: 0, already: 3 };

describe("importLines", () => {
  it.each<[string, Partial<ImportFacts>, string[]]>([
    ["nothing new", old, ["You already have all 3 cards of this file."]],
    ["nothing new, from Anki", { ...old, noFile: true }, ["You already have all 3 cards."]],
    [
      "only reviews are new",
      { ...old, reviews: 12 },
      ["You already have all 3 cards of this file. They got 12 new reviews from Anki."],
    ],
    [
      "some were there",
      { total: 5, added: 2, already: 3, reviews: 12 },
      ["You already had 3 of these cards. They got 12 new reviews from Anki."],
    ],
    [
      "suspended",
      { suspended: 2 },
      ["2 cards are suspended in Anki, so Vuurtoren suspended them too."],
    ],
    [
      "no longer suspended",
      { resumed: 2 },
      ["2 cards are no longer suspended in Anki, so they come back in Vuurtoren too."],
    ],
    [
      "what is due",
      { dueEachDay: 40 },
      [
        "In the next two weeks, about 40 cards are due each day. Each day you get as many as fit in the minutes you chose.",
      ],
    ],
    [
      "merged",
      { merged: 3, backup: FILE },
      [
        `3 of your words had two cards each. Vuurtoren merged them, so each word has one card now. Your cards from before are saved in your Downloads folder as ${FILE}.`,
      ],
    ],
    [
      "one card, nothing new",
      { total: 1, added: 0, already: 1 },
      ["You already have the card of this file."],
    ],
    [
      "one card, one new review",
      { total: 1, added: 0, already: 1, reviews: 1 },
      ["You already have the card of this file. It got 1 new review from Anki."],
    ],
    [
      "one was there",
      { total: 3, added: 2, already: 1, reviews: 1 },
      ["You already had 1 of these cards. It got 1 new review from Anki."],
    ],
    [
      "one suspended and one back",
      { suspended: 1, resumed: 1 },
      [
        "1 card is suspended in Anki, so Vuurtoren suspended it too.",
        "1 card is no longer suspended in Anki, so it comes back in Vuurtoren too.",
      ],
    ],
    [
      "one word merged",
      { merged: 1 },
      ["1 of your words had two cards. Vuurtoren merged them, so the word has one card now."],
    ],
  ])("%s", (_, more, says) => expect(importLines(facts(more))).toEqual(says));

  it("counts no word when none was merged, and names no file then", () => {
    expect(mergedText(0, FILE)).toBe("");
  });

  it("rounds what is due to 10, and says nothing under 20", () => {
    expect([19, 20, 24, 45, 0].map(dueEachDay)).toEqual([null, 20, 20, 50, null]);
  });
});
