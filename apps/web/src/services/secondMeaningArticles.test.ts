/** A second meaning has its own article or none: "het blik" is a tin, "stuk" is broken. */
import {
  type StarterWord,
  noteWithListedArticle,
  starterKeys,
  starterNote,
  starterSecondNote,
  withListedArticle,
} from "@app/anki";
import type { StopLevel } from "@app/core";
import type { WordInfo } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import { type Dictionary, composeGlosses, entryOfMeaning } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";
import { AT_9, DAY, answered, closeAll, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

const entries = fixture.entries as unknown as Dictionary;
const OTHER = {
  stof: "het",
  golf: "het",
  blik: "het",
  port: "de",
  opzet: "het",
  jacht: "het",
  koper: "de",
  cv: "de",
};
const NONE = [
  ...["weg", "stuk", "fout", "link", "succes", "publiek", "uiterlijk", "haast"],
  ...["bot", "onvoldoende", "moreel", "sterkte"],
];
/** The dictionary gives these none: a plural, and two with both. */
const OURS = { data: "de", sloop: "de", pony: "de" };
/** Nouns whose first meaning is an adverb, an adjective or a verb. */
const FROM_OTHERS = {
  weer: "het",
  arm: "de",
  lokaal: "het",
  kussen: "het",
  zout: "het",
  toedoen: "het",
};
const NOT_ASKED = ["opzet", ...Object.keys(OURS)];
const pick = (all: StarterWord[], words: string[]) =>
  words.map((p) => all.find((w) => w.word === p)!);
const secondKey = (w: StarterWord) => starterKeys(w)[1]!;

describe("the article of a second meaning", () => {
  it("is what the dictionary says of that meaning, for every noun with one", async () => {
    const all = (await loadStarterWords()).filter((w) => w.second);
    const nouns = all.filter((w) => w.pos === "noun");
    expect(nouns).toHaveLength(140);
    for (const w of nouns) {
      const said = composeGlosses(null, entries[w.word], "NOUN", secondKey(w)).article;
      expect(w.second!.article, w.word).toBe(said ?? OURS[w.word as keyof typeof OURS]);
    }
    const others = all.filter((w) => w.pos !== "noun");
    for (const w of others) {
      const entry = entryOfMeaning(secondKey(w), entries[w.word]);
      expect(entry?.pos === "noun", w.word).toBe(!!w.second!.article);
      if (w.second!.article) expect(entry!.article, w.word).toBe(w.second!.article);
    }
    expect(
      Object.fromEntries(
        others.filter((w) => w.second!.article).map((w) => [w.word, w.second!.article]),
      ),
    ).toEqual(FROM_OTHERS);
    const apart = nouns.filter((w) => w.second!.article !== w.article);
    expect(Object.fromEntries(apart.map((w) => [w.word, w.second!.article]))).toEqual({
      ...OTHER,
      ...Object.fromEntries(NONE.map((w) => [w, undefined])),
    });
  });

  it("is on its note, and a card made before shows it without being changed", async () => {
    const all = await loadStarterWords();
    for (const w of pick(all, ["stuk", "blik", "prijs", "weer", "kussen"])) {
      const made = await starterSecondNote(w, []);
      const before = await starterNote({ ...w, ...w.second!, article: w.article ?? "" }, []);
      if (!w.article) delete before.article;
      const stored = { ...before, id: made.id, key: made.key! };
      const copy = structuredClone(stored);
      expect(await noteWithListedArticle(all, stored)).toEqual(made);
      expect(stored).toEqual(copy);
    }
  });

  it("leaves the word itself and a word of the learner's own alone", async () => {
    const all = await loadStarterWords();
    const word = { key: "stuk", article: "het" };
    const own = { key: "stuk~a-theater-play", article: "het" };
    expect(withListedArticle(all, word)).toBe(word);
    expect(withListedArticle(all, own)).toBe(own);
  });

  const setup = async (dictionary: Dictionary) => {
    const all = await loadStarterWords();
    const list = pick(all, [
      ...Object.keys(OTHER),
      ...Object.keys(OURS),
      ...Object.keys(FROM_OTHERS),
      ...NONE,
      "prijs",
    ]);
    const kit = await todaySetup({
      // A second meaning's card is a level after its word: a word of every level brings them all.
      starter: [...new Set([...list, ...all.filter((w) => w.rank % 500 === 1)])],
      events: list.map((w, i) => answered(secondKey(w), AT_9 - 9 * DAY + i)),
      practice: {
        starter: { words: async () => list, stop: async (): Promise<StopLevel> => "A2" },
        dictionary: async () => dictionary,
        dictionaryHere: async () => ({ found: dictionary, pack: true }),
      },
    });
    return { kit, list };
  };

  for (const [name, dictionary] of [
    ["without a server", {}],
    ["with the dictionary", entries],
  ] as const)
    it(`names and asks it right ${name}`, async () => {
      const { kit, list } = await setup(dictionary);
      const names = await kit.practice.wordNames(list.map(secondKey));
      expect(names).toEqual(
        list.map((w) => (w.second!.article ? `${w.second!.article} ${w.word}` : w.word)),
      );
      // The words themselves keep theirs.
      if (name === "without a server")
        expect(await kit.practice.wordNames(list.map((w) => starterKeys(w)[0]!))).toEqual(
          list.map((w) => (w.article ? `${w.article} ${w.word}` : w.word)),
        );
      const asked = await kit.services.startPractice!({ kinds: ["gender"], size: list.length });
      for (const w of list) {
        const own = asked.filter((x) => x.key === secondKey(w));
        const no = NONE.includes(w.word) || NOT_ASKED.includes(w.word);
        expect(own, w.word).toHaveLength(no ? 0 : 1);
        for (const e of own) {
          expect(e.kind).toBe("gender");
          expect(e.answer, w.word).toBe(w.second!.article);
          expect(e.prompt.hint, w.word).toBeTruthy();
        }
      }
    }, 60_000);

  it("is right for a card with the first meaning's article", async () => {
    const [blik] = pick(await loadStarterWords(), ["blik"]);
    const info = { key: secondKey(blik!), article: "de", gloss: "tin, can" } as WordInfo;
    expect(composeGlosses(info, entries["blik"], "NOUN").article).toBe("het");
    expect(composeGlosses({ ...info, key: "blik" }, entries["blik"], "NOUN").article).toBe("de");
  });
});
