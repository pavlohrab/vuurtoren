import { describe, expect, it } from "vitest";
import { type StepId, type VisitFacts, nextStep, stepBefore, visitSteps } from "./order.js";

const nobody: VisitFacts = {
  phone: false,
  ankiFile: false,
  joined: null,
  hasProfile: false,
  anki: false,
  keepsAnki: false,
  freshDecks: false,
  asksServer: false,
  otherDevice: false,
  converts: false,
  reviewsKnown: false,
};
const phone: VisitFacts = {
  ...nobody,
  phone: true,
  ankiFile: true,
  asksServer: true,
};

/** What each kind of person sees. */
const PEOPLE: [who: string, facts: VisitFacts, steps: StepId[]][] = [
  ["a phone without Anki", phone, ["uses", "server", "level", "minutes", "starter", "ready"]],
  ["a computer without Anki", nobody, ["uses", "level", "minutes", "starter", "ready"]],
  [
    "moved from Anki",
    { ...nobody, anki: true, converts: true, reviewsKnown: true },
    [
      "uses",
      "choice",
      "anki",
      "decks",
      "destinations",
      "moving",
      "convert",
      "known",
      "level",
      "minutes",
      "starter",
      "ready",
    ],
  ],
  [
    "stays in Anki",
    { ...nobody, anki: true, keepsAnki: true },
    ["uses", "choice", "anki", "decks", "destinations", "level", "ready"],
  ],
  [
    "stays in Anki, with a new deck",
    { ...nobody, anki: true, keepsAnki: true, freshDecks: true },
    ["uses", "choice", "anki", "decks", "destinations", "placement", "level", "ready"],
  ],
  [
    "a phone with a deck file from Anki",
    { ...phone, anki: true, reviewsKnown: true },
    ["uses", "server", "apkg", "known", "level", "minutes", "starter", "ready"],
  ],
  [
    "an iPhone with a deck file from Anki",
    { ...nobody, ankiFile: true, anki: true, converts: true, reviewsKnown: true },
    ["uses", "apkg", "convert", "known", "level", "minutes", "starter", "ready"],
  ],
  [
    "an iPhone without Anki",
    { ...nobody, ankiFile: true },
    ["uses", "level", "minutes", "starter", "ready"],
  ],
  [
    "an iPhone with words in Anki: a deck file would move them",
    { ...nobody, ankiFile: true, anki: true, keepsAnki: true },
    ["uses", "level", "ready"],
  ],
  [
    "a phone joined to a computer with words in Vuurtoren",
    { ...phone, asksServer: false, joined: "native", hasProfile: true },
    ["uses", "phone", "ready"],
  ],
  [
    "that phone, after Yes to Anki: the deck file too",
    { ...phone, asksServer: false, joined: "native", hasProfile: true, anki: true },
    ["uses", "apkg", "phone", "ready"],
  ],
  [
    "a phone joined to a computer with words in Anki",
    { ...phone, asksServer: false, joined: "anki", hasProfile: true, anki: true },
    ["uses", "phone", "ready"],
  ],
  [
    "a phone that joined, before its first sync has finished",
    { ...phone, asksServer: false, joined: "native", anki: true },
    ["uses", "phone", "ready"],
  ],
  ["the other device, before it joins", { ...phone, otherDevice: true }, ["uses", "join", "ready"]],
  [
    "a computer that joined",
    { ...nobody, otherDevice: true, joined: "native", hasProfile: true },
    ["uses", "ready"],
  ],
];

describe("the steps of the first visit", () => {
  it.each(PEOPLE)("%s", (_, facts, steps) => {
    expect(visitSteps(facts)).toEqual(steps);
  });

  it("goes on to the next step in the list, also from one that is not in it", () => {
    expect(nextStep("uses", phone)).toBe("server");
    expect(nextStep("destinations", nobody)).toBe("level");
    expect(nextStep("starter", { ...phone, joined: "anki", hasProfile: true })).toBe("phone");
    expect(nextStep("practise", nobody)).toBe("ready");
  });

  it("a step of an older version, and the last one, lead to the last one", () => {
    expect(nextStep("first", nobody)).toBe("ready");
    expect(nextStep("ready", nobody)).toBe("ready");
  });

  it("goes back in the same list, and stays at the first", () => {
    expect(stepBefore("level", phone)).toBe("server");
    expect(stepBefore("destinations", nobody)).toBe("uses");
    expect(stepBefore("uses", nobody)).toBe("uses");
  });
});

describe("every person at every step", () => {
  const flags = [
    "phone",
    "ankiFile",
    "hasProfile",
    "anki",
    "keepsAnki",
    "freshDecks",
    "asksServer",
    "converts",
    "reviewsKnown",
  ] as const;
  const everyone = ([null, "native", "anki"] as const).flatMap((joined) =>
    Array.from({ length: 2 ** flags.length }, (_, n): VisitFacts => ({
      ...nobody,
      joined,
      ...Object.fromEntries(flags.map((f, i) => [f, !!(n & (2 ** i))])),
    })),
  );
  const STEPS = [...new Set(everyone.flatMap(visitSteps))];

  it("a step that is not in the list leads to one that is, once", () => {
    for (const f of everyone)
      for (const id of STEPS) expect(visitSteps(f)).toContain(nextStep(id, f));
  });

  it("Back leads to the first question, from anywhere", () => {
    for (const f of everyone)
      for (const id of STEPS) {
        let at = id;
        let presses = 0;
        while (at !== "uses" && presses++ < STEPS.length) at = stepBefore(at, f);
        expect(at).toBe("uses");
      }
  });
});
