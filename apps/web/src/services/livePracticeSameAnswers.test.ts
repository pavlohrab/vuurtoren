import { afterEach, expect, it } from "vitest";
import type { StarterWord } from "@app/anki";
import { checkAnswer, meansTheSame } from "@app/core";
import { answered, AT_9, bare, cards, closeAll, DAY, todaySetup, usedApp } from "./todayTestKit.js";

afterEach(closeAll);

const STARTER = [
  { rank: 1, word: "de", pos: "determiner", gloss: "the" },
  { rank: 4, word: "het", pos: "determiner", gloss: "the" },
  { rank: 7, word: "en", pos: "conjunction", gloss: "and" },
];

// At A1 the meaning is asked first (meaningFirst).
it("Write it in Dutch takes every word of the list that the English is right for", async () => {
  const kit = await todaySetup({
    starter: STARTER,
    events: usedApp(),
    practice: {
      ...bare(["de", "het", "en"]),
      starter: { words: async () => STARTER, stop: async () => "A2" },
    },
  });
  const written = async (key: string) =>
    (await kit.services.startPractice({ keys: [key] })).find((e) => e.kind === "write")!;
  const de = await written("de");
  expect(de.prompt.text).toBe("the");
  expect(checkAnswer(de, "het").correct).toBe(true);
  expect(checkAnswer(de, "en").correct).toBe(false);
});

const LETTER = [
  { rank: 1, word: "brief", article: "de", pos: "noun", gloss: "letter" },
  { rank: 2, word: "kunnen", pos: "verb", gloss: "can" },
  { rank: 3, word: "blik", article: "het", pos: "noun", gloss: "can" },
];

it("Write keeps a noun and a verb apart, as the starter list has them", async () => {
  const kit = await todaySetup({
    starter: LETTER,
    events: usedApp(),
    practice: {
      ...bare(LETTER.map((w) => w.word)),
      starter: { words: async () => LETTER, stop: async () => "A2" },
    },
  });
  const can = (await kit.services.startPractice({ keys: ["kunnen"] })).find(
    (e) => e.kind === "write",
  )!;
  expect(checkAnswer(can, "kunnen").correct).toBe(true);
  expect(checkAnswer(can, "blik").correct).toBe(false);
});

it("a noun of the learner's own counts with its article", async () => {
  const added = cards([{ key: "epistel", id: 900, position: 1 }]);
  if (added.type !== "NativeNotesAdded") throw new Error("no notes");
  const note = { ...added.notes[0]!, gloss: "letter", article: "het" };
  const kit = await todaySetup({
    starter: LETTER,
    events: [...usedApp(), { ...added, notes: [note] }],
    practice: {
      ...bare([...LETTER.map((w) => w.word), "epistel"]),
      starter: { words: async () => LETTER, stop: async () => "A2" },
    },
  });
  const letter = (await kit.services.startPractice({ keys: ["brief"], atRung: 3 })).find(
    (e) => e.kind === "write",
  )!;
  expect(checkAnswer(letter, "het epistel").correct).toBe(true);
  expect(checkAnswer(letter, "epistel").correct).toBe(true);
  // Its own article is known from the list, so the answer without it still counts, with a note.
  expect(checkAnswer(letter, "brief")).toEqual({
    correct: true,
    note: "With its article: de brief",
  });
});

it("a card with the list's English and an article has the list's article", async () => {
  const EVENING = [{ rank: 1, word: "avond", article: "de", pos: "noun", gloss: "evening" }];
  const added = cards([{ key: "avond", id: 900, position: 1 }]);
  if (added.type !== "NativeNotesAdded") throw new Error("no notes");
  const kit = await todaySetup({
    starter: LETTER,
    events: [...usedApp(), { ...added, notes: [{ ...added.notes[0]!, gloss: "the evening" }] }],
    practice: {
      ...bare(["avond", ...LETTER.map((w) => w.word)]),
      starter: { words: async () => EVENING, stop: async () => "A2" },
    },
  });
  expect(await kit.practice.wordNames(["avond"])).toEqual(["de avond"]);
});

it("a blank gives another try after the other word, also in a lesson of one kind", async () => {
  const EACH = [
    { rank: 1, word: "elk", pos: "determiner", gloss: "each" },
    { rank: 2, word: "ieder", pos: "determiner", gloss: "each" },
  ];
  const kit = await todaySetup({
    starter: EACH,
    events: [...usedApp(), answered("elk", AT_9 - 3 * DAY)],
    practice: {
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas.map((l) => [l, [{ pos: "pron", glosses: ["each"], article: null }]]),
        ),
      starter: { words: async () => EACH, stop: async () => "A2" },
    },
  });
  const inBlank = (await kit.services.startPractice({ kinds: ["cloze-typed"] })).find(
    (e) => e.key === "elk",
  )!;
  expect(meansTheSame(inBlank, "ieder")).toBe("ieder");
  expect(meansTheSame(inBlank, "elk")).toBeUndefined();
  // Judged, as the second time, it is no answer.
  expect(checkAnswer(inBlank, "ieder")).toEqual({ correct: false });
});

// At A1 "erg" is asked for its meaning among words of other sorts; the starter list says that it
// can be "bad" too. At A2 it is typed.
const VERY = [
  {
    rank: 1,
    word: "erg",
    pos: "adverb",
    gloss: "very",
    second: { gloss: "bad, awful", sense: "bad, awful" },
  },
  { rank: 2, word: "slecht", pos: "adjective", gloss: "bad" },
  { rank: 3, word: "huis", pos: "noun", gloss: "house" },
  { rank: 4, word: "hond", pos: "noun", gloss: "dog" },
  { rank: 5, word: "water", pos: "noun", gloss: "water" },
] as unknown as StarterWord[];
const POS: Record<string, string> = { erg: "adv", slecht: "adj" };

it.each([
  ["A1", "meaning-choice"],
  ["A2", "word typed"],
] as const)("at %s a word alone of its sort is asked as %s", async (level, kind) => {
  const kit = await todaySetup({
    starter: VERY,
    events: [...usedApp(), ...VERY.map((w, i) => answered(w.word, AT_9 - 3 * DAY + i))],
    practice: {
      dictionary: async (lemmas) =>
        Object.fromEntries(
          lemmas.map((l) => [
            l,
            [
              {
                pos: POS[l] ?? "noun",
                glosses: [VERY.find((w) => w.word === l)?.gloss ?? l],
                article: null,
              },
            ],
          ]),
        ),
      starter: { words: async () => VERY, stop: async () => level },
    },
  });
  const erg = (
    await kit.services.startPractice({
      keys: ["erg", "slecht", "huis", "hond", "water"],
      atRung: 1,
    })
  ).find((e) => e.key === "erg" && e.kind !== "pairs" && e.kind !== "meet")!;
  if (kind === "meaning-choice") {
    expect(erg.kind).toBe(kind);
    expect(erg.choices).toContain("very");
    expect(erg.choices).not.toContain("bad");
  } else expect(erg.choices).toBeUndefined();
});
