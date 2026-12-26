/**
 * Over the whole starter list: the English that Write shows does not hold the Dutch answer, and
 * every other word of the list that is asked with the same English counts.
 */
import { type StarterWord, starterKeys } from "@app/anki";
import { type Exercise, type StopLevel, checkAnswer, withoutArticle } from "@app/core";
import { afterEach, expect, it } from "vitest";
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import type { Dictionary } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";
import { AT_9, DAY, answered, closeAll, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

const entries = fixture.entries as unknown as Dictionary;

const written = async (list: StarterWord[], dictionary: Dictionary, keys: string[]) => {
  const kit = await todaySetup({
    starter: list,
    events: keys.map((k, i) => answered(k, AT_9 - 9 * DAY + i)),
    practice: {
      starter: { words: async () => list, stop: async (): Promise<StopLevel> => "A2" },
      dictionary: async () => dictionary,
      dictionaryHere: async () => ({ found: dictionary, pack: true }),
    },
  });
  return kit.services.startPractice!({ kinds: ["write"], size: keys.length });
};

const keyOf = (list: StarterWord[], word: string) =>
  starterKeys(list.find((w) => w.word === word)!)[1]!;

/** The Dutch words that go with the answer stay, with a gap for it. */
const PATTERNS = [
  "afvragen: to wonder (zich …)",
  "de mate: moderation (met …)",
  "een paar: a few (een …)",
  "eenmaal: just, simply (nu …)",
  "eens: agreed (het … zijn)",
  "enig: only (… kind)",
  "het gelijk: being right (… hebben)",
  "het slot: end (tot …)",
  "het tal: many, numerous (… van)",
  "het toedoen: doing (door … van)",
  "houden: to love (… van)",
  "kwalijk: to hold against (… nemen)",
  "lijken: to look like (… op)",
  "schelen: to care (kan me niet …)",
  "stellen: to ask (een vraag …)",
  "uitkomen: to suit (goed …)",
  "uitlaten: to comment (zich …)",
  "vlak: right, just (… bij)",
  "voegen: to join (zich … bij)",
  "voordoen: to occur (zich …)",
  "zorgen: to take care (… voor)",
];

/** Small words with the same English that do not stand for each other (`inBlank.ts`). */
const USED_IN_ANOTHER_WAY = [
  "as well as: alsook, not zowel",
  "as well as: evenals, not zowel",
  "both: allebei, not zowel",
  "both: beide, not zowel",
  "no: nee, not geen",
  "one: één, not men",
  "you: je, not men",
  "you: jij, not men",
  "you: jou, not men",
];

it.each([
  ["without a server", {}],
  ["with the dictionary", entries],
] as const)(
  "the English in Write decides what is right %s",
  async (_, dictionary) => {
    const list = await loadStarterWords();
    const keys = list.flatMap((w) => starterKeys(w));
    // A word and its second meaning are not asked on one day.
    const all = [
      ...(await written(
        list,
        dictionary,
        list.map((w) => starterKeys(w)[0]!),
      )),
      ...(await written(
        list,
        dictionary,
        list.flatMap((w) => starterKeys(w).slice(1)),
      )),
    ];
    const asked = new Map(all.map((e): [string, Exercise] => [e.key, e]));
    expect(asked.size).toBe(keys.length);

    const lemmas = new Map(list.flatMap((w) => starterKeys(w).map((k) => [k, w.word])));
    const words = (text: string) => text.toLowerCase().split(/[^\p{L}'-]+/u);
    const shows = [...asked.values()].filter((e) => {
      const [lemma, text] = [lemmas.get(e.key)!.toLowerCase(), e.prompt.text];
      const inBrackets = (text.match(/\([^)]*\)/g) ?? []).join(" ");
      // "drug" and "water" are the same word in English.
      return (
        words(inBrackets).includes(lemma) && !words(text.replace(/\([^)]*\)/g, "")).includes(lemma)
      );
    });
    expect(shows.map((e) => `${e.answer}: ${e.prompt.text}`)).toEqual([]);

    const same = new Map<string, Exercise[]>();
    for (const e of asked.values())
      same.set(e.prompt.text, [...(same.get(e.prompt.text) ?? []), e]);
    const isNoun = (e: Exercise) => /^(de|het|een) /.test(e.answer);
    const refused = [...same.values()].flatMap((group) =>
      group.flatMap((a) =>
        group
          // "back" is "de rug" or "terug", and the learner knows which.
          .filter((b) => isNoun(a) === isNoun(b) && !checkAnswer(a, b.answer).correct)
          .map((b) => `${a.prompt.text}: ${a.answer}, not ${b.answer}`),
      ),
    );
    expect(refused).toEqual([]);

    // Each part of the English shown is in the list's English of the other word too: "only" of
    // "alleen" stands in "only, just".
    const partsOf = (text: string) =>
      text
        .split(/[,;/](?![^(]*\))/)
        .map((p) => withoutArticle(p.trim()).replace(/^the present$/, "present"));
    const inList = new Map(
      list.flatMap((w) =>
        starterKeys(w).map((key, i) => {
          const { gloss, article } = i ? w.second! : w;
          // The sort of "stuk" as broken is not in the list.
          const sort = article ? "noun" : i && w.pos === "noun" ? undefined : w.pos;
          return [key, { word: w.word, sort, parts: partsOf(gloss) }] as const;
        }),
      ),
    );
    const byPart = new Map<string, string[]>();
    for (const [key, { parts }] of inList)
      for (const p of parts) byPart.set(p, [...(byPart.get(p) ?? []), key]);
    const apart = (sort?: string) => sort === "noun" || sort === "verb";
    const lost = [...asked.values()].flatMap((e) => {
      const [mine, parts] = [inList.get(e.key)!, partsOf(e.prompt.text)];
      return (byPart.get(parts[0]!) ?? [])
        .map((key) => inList.get(key)!)
        .filter(
          (its) =>
            its.word !== mine.word &&
            parts.every((p) => its.parts.includes(p)) &&
            mine.sort &&
            its.sort &&
            (mine.sort === its.sort || !(apart(mine.sort) || apart(its.sort))) &&
            !checkAnswer(e, its.word).correct,
        )
        .map((its) => `${e.prompt.text}: ${mine.word}, not ${its.word}`);
    });
    expect([...new Set(lost)].sort()).toEqual(USED_IN_ANOTHER_WAY);

    // With the dictionary, "eens" and "vlak" have the English of another meaning first.
    const patterns = [...asked.values()].filter((e) => e.prompt.text.includes("…"));
    const expected = PATTERNS.filter((p) => dictionary !== entries || !/^(eens|vlak):/.test(p));
    expect(patterns.map((e) => `${e.answer}: ${e.prompt.text}`).sort()).toEqual(expected);
    expect(checkAnswer(asked.get(keyOf(list, "boodschap"))!, "boodschappen").correct).toBe(true);
    expect(checkAnswer(asked.get(keyOf(list, "voegen"))!, "aansluiten").correct).toBe(true);
    expect(asked.get(keyOf(list, "boodschap"))!.prompt.text).toBe("groceries");
    expect(asked.get(keyOf(list, "kost"))!.prompt.text).toBe("costs");
  },
  200_000,
);
