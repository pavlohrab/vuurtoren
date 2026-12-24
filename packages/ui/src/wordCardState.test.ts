import { describe, expect, it } from "vitest";
import type { InspectorAnki, InspectorEntry } from "@app/core";
import { wordCardState } from "./wordCardState.js";
import { entry } from "./test-wordCard.js";

type Params = Parameters<typeof wordCardState>[0];

const word = (anki: Partial<InspectorAnki> = {}, more: Partial<InspectorEntry> = {}) => ({
  ...entry,
  ...more,
  anki: { ...entry.anki, ...anki },
});
const card = (status: InspectorAnki["status"], anki: Partial<InspectorAnki> = {}) => ({
  status,
  noteIds: [1],
  cardIds: [10],
  ...anki,
});
const studied = [
  { gloss: "to live", key: "wonen~live", state: "learning" as const },
  { gloss: "to stay", key: "wonen~stay", state: "learning" as const },
];

/** What the footer says: the line, the buttons as "act:label" (a * marks the filled one), off, hint. */
function said(p: Partial<Params>) {
  const s = wordCardState({
    entry: word(),
    error: false,
    native: true,
    busy: false,
    canUndo: null,
    ...p,
  });
  return [
    s.line,
    s.acts.map((a) => `${a.main ? "*" : ""}${a.act}:${a.label}`),
    ...(s.disabled ? ["off"] : []),
    ...(s.hint ? [s.hint] : []),
  ];
}

const KNOW = "know:I know it";

type Row = [string, Partial<Params>, unknown[]];

const ROWS: Row[] = [
  [
    "no card",
    { meaning: "to live", deck: "Vuurtoren::Core 2k" },
    ["Not in your words", ["*add:Learn “to live”", KNOW], "New cards go to Core 2k"],
  ],
  ["no card, no meaning", {}, ["Not in your words", ["*add:Add to my words", KNOW]]],
  [
    "the first of several meanings is quoted",
    { meaning: "to live, to reside" },
    ["Not in your words", ["*add:Learn “to live”", KNOW]],
  ],
  [
    "a meaning of 24 characters is quoted",
    { meaning: "to make oneself scarce!!" },
    ["Not in your words", ["*add:Learn “to make oneself scarce!!”", KNOW]],
  ],
  [
    "a longer meaning is not quoted",
    { meaning: "to make oneself scarce!!!" },
    ["Not in your words", ["*add:Learn wonen", KNOW]],
  ],
  [
    "a part of a longer saved meaning is not quoted",
    { entry: word(undefined, { senseHere: "hard", studyGloss: "hard work" }) },
    ["Not in your words", ["*add:Learn wonen", KNOW]],
  ],
  [
    "one whole alternative of the saved meaning is quoted",
    { entry: word(undefined, { senseHere: "shout", studyGloss: "to call; to shout" }) },
    ["Not in your words", ["*add:Learn “shout”", KNOW]],
  ],
  [
    "shown with two alternatives, only the second one saved, is not quoted",
    { entry: word(undefined, { senseHere: "to call, shout", studyGloss: "shout" }) },
    ["Not in your words", ["*add:Learn wonen", KNOW]],
  ],
  [
    "no card, Anki",
    { native: false, meaning: "to live", deck: "Core 2k" },
    ["Not in Anki", ["*add:Add to Anki", KNOW], "New cards go to Core 2k"],
  ],
  [
    "no card, Anki, a meaning card",
    {
      native: false,
      entry: word(
        {},
        { meaning: { gloss: "bench", wordKey: "bank" }, lemma: "bank", glosses: ["bench"] },
      ),
    },
    ["Not in Anki", ["*add:Learn “bench”", KNOW]],
  ],
  [
    "Anki not reachable, no card",
    { native: false, entry: word({ status: "unavailable", detail: "cannot reach Anki" }) },
    ["Anki not reachable. cannot reach Anki", ["*add:Add to Anki", KNOW], "off"],
  ],
  [
    "Anki not reachable, a card",
    { native: false, entry: word(card("unavailable", { detail: "cannot reach Anki" })) },
    ["Anki not reachable. cannot reach Anki", ["*learn:Learn wonen", KNOW], "off"],
  ],
  [
    "Anki not reachable, set by hand",
    {
      native: false,
      entry: word(card("unavailable", { detail: "no answer", overridden: true }), {
        state: "known",
      }),
    },
    ["Anki not reachable. no answer", ["followAnki:Follow your Anki card"]],
  ],
  ["just added", { canUndo: "added" }, ["Added, new card", ["undo:Undo"]]],
  ["just marked known", { canUndo: "known" }, ["Known, marked just now", ["undo:Undo"]]],
  ["new card", { entry: word(card("new")) }, ["New card", ["*learn:Learn wonen", KNOW]]],
  [
    "new card that you learn next",
    { entry: word(card("new", { detail: "New card · next in Core 2k" })) },
    ["New card. You learn it next.", ["*learn:Learn wonen", KNOW]],
  ],
  [
    "new card with the meaning it teaches",
    {
      entry: word(card("new"), {
        glosses: ["to give up, relinquish"],
        studyGloss: "to give up, relinquish",
      }),
    },
    ["New card", ["*learn:Learn “to give up”", KNOW]],
  ],
  [
    "new card with another English word than the card shows",
    { entry: word(card("new"), { glosses: ["afraid", "scared"], studyGloss: "scared" }) },
    ["New card", ["*learn:Learn wonen", KNOW]],
  ],
  [
    "new card whose English has the word that the card shows",
    { entry: word(card("new"), { glosses: ["scared"], studyGloss: "to be afraid, scared" }) },
    ["New card", ["*learn:Learn “scared”", KNOW]],
  ],
  [
    "the meaning of the sentence, first on the card",
    {
      entry: word(undefined, {
        glosses: ["to live"],
        senseHere: "to reside",
        studyGloss: "to reside",
      }),
    },
    ["Not in your words", ["*add:Learn “to reside”", KNOW]],
  ],
  [
    "no card, and the sentence says something that the new card does not",
    {
      entry: word(undefined, {
        glosses: ["to go up"],
        sentenceGloss: "go out into",
        studyGloss: "to go up",
      }),
    },
    ["Not in your words", ["*add:Learn wonen", KNOW]],
  ],
  [
    "new card buried",
    {
      native: false,
      entry: word(card("new", { detail: "New card · in Core 2k · buried until tomorrow" })),
    },
    ["New card, buried until tomorrow", ["*learn:Learn wonen", KNOW]],
  ],
  [
    "suspended",
    { entry: word(card("suspended", { detail: "Suspended" })) },
    ["Suspended", ["*learn:Turn the card on and learn next", KNOW]],
  ],
  [
    "learning",
    {
      entry: word(card("review", { detail: "In review · due in 6 days" }), { state: "learning" }),
    },
    ["Learning, due in 6 days", [KNOW]],
  ],
  [
    "learning, no due day",
    { entry: word(card("learning", { detail: "Learning" }), { state: "learning" }) },
    ["Learning", [KNOW]],
  ],
  [
    "a suspended card in review",
    {
      native: false,
      entry: word(card("review", { detail: "In review · suspended" }), { state: "learning" }),
    },
    ["Suspended", [KNOW]],
  ],
  [
    "learnt to maturity",
    { entry: word(card("review", { detail: "In review · due in 30 days" }), { state: "known" }) },
    ["Known, due in 30 days", []],
  ],
  [
    "known by you",
    {
      entry: word(card("review", { markedKnown: true, overridden: true }), { state: "known" }),
    },
    ["Known, marked by you", ["relearn:Learn it again"]],
  ],
  [
    "known by you, with a card",
    {
      entry: word(card("review", { knownByYou: true, detail: "In review · due in 25 days" }), {
        state: "known",
      }),
    },
    ["Known, marked by you", ["relearn:Learn it again"]],
  ],
  [
    "marked by you once, and forgotten since",
    { entry: word(card("learning", { knownByYou: true }), { state: "learning" }) },
    ["Learning", [KNOW]],
  ],
  [
    "just marked known, with the entry the app has by then",
    {
      canUndo: "known",
      entry: word(card("review", { markedKnown: true, overridden: true }), { state: "known" }),
    },
    ["Known, marked just now", ["undo:Undo"]],
  ],
  [
    "a new card has no deck to choose",
    { entry: word(card("new")), deck: "Core 2k" },
    ["New card", ["*learn:Learn wonen", KNOW]],
  ],
  [
    "set by hand, the Anki card gone",
    {
      native: false,
      entry: word({ markedKnown: true, overridden: true }, { state: "known" }),
    },
    ["Known, set by hand", ["*add:Add to Anki", "followAnki:Follow your Anki card"]],
  ],
  [
    "studied by its meanings, set by hand to something else",
    { entry: word({ overridden: true }, { studiedMeanings: studied, state: "learning" }) },
    ["You study “to live” and “to stay”", ["followPractice:Follow your practice here"]],
  ],
  [
    "studied by its meanings",
    { entry: word({}, { studiedMeanings: studied }), deck: "Core 2k" },
    ["You study “to live” and “to stay”", []],
  ],
  [
    "met",
    { entry: word({}, { state: "seen" }), meaning: "to live", deck: "Core 2k" },
    ["Met while reading", ["*add:Learn “to live”", KNOW], "New cards go to Core 2k"],
  ],
  [
    "met, no meaning",
    { entry: word({}, { state: "seen" }) },
    ["Met while reading", ["*add:Add to my words", KNOW]],
  ],
  ["ignored", { entry: word({}, { state: "ignored" }) }, ["Ignored", ["unignore:Stop ignoring"]]],
  [
    "set by hand",
    {
      native: false,
      entry: word(card("review", { markedKnown: true, overridden: true }), { state: "known" }),
    },
    ["Known, set by hand", ["followAnki:Follow your Anki card"]],
  ],
  [
    "set by hand to something else, your own cards",
    {
      entry: word(card("review", { detail: "In review · due today", overridden: true }), {
        state: "learning",
      }),
    },
    ["Learning, due today", [KNOW, "followPractice:Follow your practice here"]],
  ],
  [
    "card not available",
    { entry: word(card("unavailable", { detail: "boom" })) },
    ["Card not available", ["*learn:Learn wonen", KNOW], "off"],
  ],
  ["loading", { entry: null }, ["Loading the word", []]],
  ...[
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
    "NLP service unreachable at http://box:8000 (TypeError: Failed to fetch)",
  ].map((message): Row => [
    `failed, no connection: ${message}`,
    { entry: null, error: new Error(message) },
    [
      "This word didn't load because there is no connection. Press Try again.",
      ["*retry:Try again"],
    ],
  ]),
  ...[new Error("database is locked"), new Error("NLP /analyze: HTTP 500 boom"), "boom"].map(
    (error): Row => [
      `failed for another reason: ${String(error)}`,
      { entry: null, error },
      ["This word didn't load. Press Try again.", ["*retry:Try again"]],
    ],
  ),
];

describe("wordCardState", () => {
  it.each(ROWS)("%s", (_, params, expected) => {
    expect(said(params)).toEqual(expected);
  });

  it("busy turns the buttons off", () => {
    expect(said({ busy: true })).toContain("off");
    expect(said({ busy: true, canUndo: "added" })).toContain("off");
    expect(said({})).not.toContain("off");
  });

  it("names the word that says the state, for the pop", () => {
    const state = (p: Partial<Params>) =>
      wordCardState({
        entry: word(),
        error: false,
        native: true,
        busy: false,
        canUndo: null,
        ...p,
      }).word;
    expect(state({ canUndo: "added" })).toBe("Added");
    expect(state({ entry: word(card("new")) })).toBe("New card");
    expect(state({})).toBeUndefined();
  });
});

describe("wordCardState and the rung the word counts at (S61)", () => {
  const due = { entry: word(card("review", { detail: "due in 3 days" }), { state: "learning" }) };

  it("says Known for a word the list counts as known, and keeps the buttons", () => {
    expect(said({ ...due, credited: true })).toEqual(["Known, due in 3 days", [KNOW]]);
    expect(said({ ...due, credited: false })).toEqual(["Learning, due in 3 days", [KNOW]]);
  });

  it("holds the line until the rungs are read", () => {
    expect(said({ ...due, credited: null })).toEqual(["\u00a0", [KNOW]]);
  });
});

it("says Known for a word known from practice without a card, and keeps its buttons", () => {
  expect(said({ meaning: "to live", credited: true })).toEqual([
    "Known",
    ["*add:Learn “to live”", KNOW],
  ]);
});

describe("the row's state stands first on the card's line", () => {
  const line = (p: Partial<Params>) => said(p)[0];
  const at = (status: InspectorAnki["status"], state: InspectorEntry["state"], detail?: string) =>
    word(card(status, detail ? { detail } : {}), { state });

  it("a saved word without an answer", () => {
    expect(line({ entry: at("new", "learning"), credited: false })).toBe("Learning, new card");
    expect(
      line({ entry: at("new", "learning", "New card · buried until tomorrow"), credited: false }),
    ).toBe("Learning, new card, buried until tomorrow");
    expect(line({ entry: at("new", "seen"), credited: false })).toBe("New card");
  });

  it("a card on hold", () => {
    expect(line({ entry: at("suspended", "known"), credited: true })).toBe("Known, suspended");
    expect(line({ entry: at("suspended", "learning"), credited: false })).toBe(
      "Learning, suspended",
    );
  });

  it("a word known through a meaning", () => {
    const entry = word({}, { studiedMeanings: studied });
    expect(line({ entry, credited: true })).toBe("Known, you study “to live” and “to stay”");
    expect(line({ entry, credited: false })).toBe("Learning, you study “to live” and “to stay”");
  });

  it("with words in Anki the line stays", () => {
    expect(line({ entry: at("suspended", "known"), native: false })).toBe("Suspended");
  });

  it("the buttons follow the stored state", () => {
    expect(said({ entry: at("new", "learning"), credited: true })[1]).toEqual(
      said({ entry: at("new", "learning") })[1],
    );
  });
});
