/** A word is asked with the English of its card, in sentences where it is that sort of word. */
import { type StarterWord, starterKeys } from "@app/anki";
import type { ExampleSentence, StopLevel } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, expect, it } from "vitest";
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import type { Dictionary } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";
import { AT_9, DAY, answered, closeAll, storyText, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

const entries = fixture.entries as unknown as Dictionary;
/** For each word, its sentences as a noun and as another sort, and its sort there. */
const TEXTS = {
  weg: ["De weg is erg lang.", "Mijn broer is al weg.", "ADV"],
  fout: ["Deze fout is erg klein.", "Dat antwoord is helemaal fout.", "ADJ"],
  stuk: ["Dit stuk is erg groot.", "Mijn fiets is weer stuk.", "ADJ"],
} as const;
type Word = keyof typeof TEXTS;
const WORDS = Object.keys(TEXTS) as Word[];

const setup = async (dictionary: Dictionary, cards: "first" | "both", other: ExampleSentence[]) => {
  const all = await loadStarterWords();
  const list = WORDS.map((word) => all.find((w) => w.word === word)!);
  const shown: StarterWord[] =
    cards === "both" ? [...list, ...all.filter((w) => w.rank % 500 === 1)] : list;
  // The text with the other sort was read last, so the word is met as that sort first.
  const events: AppEvent[] = WORDS.flatMap((w) => [
    ...storyText(`noun-${w}`, TEXTS[w][0], { [w]: "NOUN" }),
    ...storyText(`other-${w}`, TEXTS[w][1], { [w]: TEXTS[w][2] }),
  ]);
  const kit = await todaySetup({
    starter: shown,
    events: [...events, ...WORDS.map((w, i) => answered(w, AT_9 - 9 * DAY + i))],
    practice: {
      starter: { words: async () => list, stop: async (): Promise<StopLevel> => "A2" },
      dictionary: async () => dictionary,
      dictionaryHere: async () => ({ found: dictionary, pack: true }),
      data: {
        degraded: () => false,
        forms: async () => ({}),
        similar: async () => ({}),
        sentences: async () => ({ fout: other }),
      } as never,
    },
  });
  const wordsOf = async (keys: string[]) => {
    const infos = new Map((await kit.repo.wordsByKeys("nl", keys)).map((i) => [i.key, i]));
    const of = keys.map((key) => ({ key, info: infos.get(key) ?? null }));
    return (await kit.practice.buildWordData("nl", of)).words;
  };
  return { list, wordsOf, kit };
};

/** A text of the test kit has no tokens for its full stops. */
const asRead = (sentence: string) => sentence.replace(/\.$/, "");

const WRONG: ExampleSentence = {
  text: "Je hebt het fout.",
  target: [12, 16],
  source: "tatoeba",
  translation: "You are wrong.",
};

for (const [name, dictionary] of [
  ["without a server", {}],
  ["with the dictionary", entries],
] as const) {
  it(`asks the noun with its own English and its own sentences ${name}`, async () => {
    const { list, wordsOf, kit } = await setup(dictionary, "first", [WRONG]);
    for (const [i, w] of (await wordsOf(WORDS)).entries()) {
      const its = TEXTS[w.key as Word];
      expect([w.key, w.pos, w.glosses[0]]).toEqual([w.key, "NOUN", list[i]!.gloss]);
      expect(w.sentences.map((s) => s.text)).toEqual([list[i]!.sentence, asRead(its[0])]);
    }
    const blanks = await kit.services.startPractice!({ kinds: ["cloze-typed"], size: 3 });
    expect(Object.fromEntries(blanks.map((e) => [e.key, e.prompt.hint]))).toEqual({
      weg: "way, road",
      fout: "mistake",
      stuk: "piece",
    });
  });

  it(`asks the other meaning in no sentence of the noun ${name}`, async () => {
    const { list, wordsOf } = await setup(dictionary, "both", []);
    for (const [i, w] of (await wordsOf(list.map((x) => starterKeys(x)[1]!))).entries()) {
      expect(w.pos).not.toBe("NOUN");
      expect(w.glosses[0]).toBe(list[i]!.second!.gloss);
      expect(w.sentences.map((s) => s.text)).not.toContain(asRead(TEXTS[WORDS[i]!][0]));
    }
  });
}
