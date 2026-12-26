/**
 * What Write takes for each word of the starter list, with its note, by the table in
 * packages/core/src/practice/articles.ts.
 */
import { type StarterWord, starterKey, starterKeys } from "@app/anki";
import { type Exercise, type StopLevel, checkAnswer } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import pack from "./packEntries.fixture.json" with { type: "json" };
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import type { Dictionary } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";
import { AT_9, DAY, answered, cards, closeAll, storyText, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

/** Entries as the dictionary pack 2026.12.1 has them. */
const entries = { ...fixture.entries, ...pack.entries } as unknown as Dictionary;
const POS: Record<string, string> = { adjective: "adj", adverb: "adv", "proper noun": "name" };
/** What a pack may say of a word that no fixture has an entry of: for no noun, a noun comes first. */
const madeUp = (w: StarterWord): Dictionary[string] =>
  (w.pos === "noun"
    ? [{ pos: "noun", glosses: [w.gloss], article: w.article ?? null }]
    : [
        { pos: "noun", glosses: ["another meaning"], article: "het" },
        { pos: POS[w.pos] ?? w.pos, glosses: [w.gloss], article: null },
      ]) as Dictionary[string];

/** The words of `keys` as Write asks them; `tagged`: a text has each of `list` as a noun. */
async function written(
  list: StarterWord[],
  keys: string[],
  dictionary: Dictionary,
  o: { tagged?: boolean; own?: AppEvent } = {},
): Promise<Map<string, Exercise>> {
  const words = [...list.map((w) => w.word), ...keys];
  const nouns = Object.fromEntries(words.map((w) => [w.toLowerCase(), "NOUN"]));
  const kit = await todaySetup({
    starter: list,
    events: [
      ...(o.own ? [o.own] : []),
      ...(o.tagged ? storyText("t1", words.map((w) => `Het ${w}.`).join(" "), nouns) : []),
      ...keys.map((key, i) => answered(key, AT_9 - 9 * DAY + i)),
    ],
    practice: {
      starter: { words: async () => list, stop: async (): Promise<StopLevel> => "B1" },
      dictionary: async () => dictionary,
      dictionaryHere: async () => ({ found: dictionary, pack: true }),
    },
  });
  const asked = await kit.services.startPractice!({ kinds: ["write"], size: keys.length });
  return new Map(asked.filter((e) => e.kind === "write").map((e) => [e.key, e]));
}

const NO = "refused";
const ARTICLES = ["", "de ", "het ", "een "];
/** What the word alone, with de, with het and with een gets: its note, "" for none, or refused. */
const answers = (e: Exercise | undefined, word: string) =>
  e
    ? ARTICLES.map((a) => {
        const { correct, note } = checkAnswer(e, a + word);
        return correct ? (note ?? "") : NO;
      })
    : ["not asked"];

const also = (named: string) => `Also right. The word here was ${named}.`;
const here = (named: string) => `The word here was ${named}.`;
/** Read by hand from Dutch, and not from what the app has: nouns with both articles. */
const BOTH = new Set([
  ...["blog", "figuur", "tablet", "omslag", "icoon", "weblog", "soort", "commentaar"],
  ...["schilderij", "eigendom", "personage", "label"],
]);
const BOTH_SECOND = new Set(["pony", "sloop"]);

/** The table: what a word with this article gets. */
function expected(word: string, article: string | undefined, both: boolean, noun: boolean) {
  if (!noun) return ["", NO, NO, NO];
  if (article !== "de" && article !== "het")
    return both
      ? ["", also(word), also(word), here(word)]
      : ["", here(word), here(word), here(word)];
  const named = `${article} ${word}`;
  const its = `With its article: ${named}`;
  return ARTICLES.map((a) =>
    a.trim() === article ? "" : both && a !== "" && a !== "een " ? also(named) : its,
  );
}
/** The words that do not follow the table, with what they get. */
function off(
  asked: ReadonlyMap<string, Exercise>,
  words: { key: string; word: string; wants: string[] }[],
) {
  return words.flatMap(({ key, word, wants }) => {
    const got = answers(asked.get(key), word);
    return JSON.stringify(got) === JSON.stringify(wants) ? [] : [{ key, got, wants }];
  });
}

const A_FEW = ["With its article: een paar", NO, NO, ""];

for (const [name, online, tagged] of [
  ["without a server", false, false],
  ["with the dictionary", true, false],
  ["where a text has each word as a noun", false, true],
  ["with the dictionary, where a text has each word as a noun", true, true],
] as const)
  describe(name, () => {
    const dictionaryOf = (list: readonly StarterWord[]): Dictionary =>
      online ? Object.fromEntries(list.map((w) => [w.word, entries[w.word] ?? madeUp(w)])) : {};

    it("every second meaning", async () => {
      const list = (await loadStarterWords()).filter((w) => w.second);
      const keyOf = (w: StarterWord) => starterKeys(w)[1]!;
      const asked = await written(list, list.map(keyOf), dictionaryOf(list), { tagged });
      const words = list.map((w) => ({
        key: keyOf(w),
        word: w.word,
        wants:
          w.word === "paar"
            ? A_FEW
            : expected(w.word, w.second!.article, BOTH_SECOND.has(w.word), !!w.second!.article),
      }));
      expect(off(asked, words)).toEqual([]);
    }, 120_000);

    it("every noun", async () => {
      const list = (await loadStarterWords()).filter((w) => w.pos === "noun");
      const asked = await written(list, list.map(starterKey), dictionaryOf(list), { tagged });
      const words = list.map((w) => ({
        key: starterKey(w),
        word: w.word,
        wants: expected(w.word, w.article, BOTH.has(w.word), true),
      }));
      expect(off(asked, words)).toEqual([]);
    }, 120_000);

    it("every word that is no noun, and a name with any article", async () => {
      const list = (await loadStarterWords()).filter((w) => w.pos !== "noun");
      expect(list.length).toBeGreaterThan(2300);
      const asked = await written(list, list.map(starterKey), dictionaryOf(list), { tagged });
      const words = list.map((w) => ({
        key: starterKey(w),
        word: w.word,
        wants: expected(w.word, w.article, false, w.pos === "proper noun"),
      }));
      expect(off(asked, words)).toEqual([]);
    }, 120_000);
  });

/** Cards of the learner's own, of words that the list does not have. */
const ownCards = (words: { key: string; gloss: string; article?: string }[]): AppEvent => {
  const added = cards(words.map((w, i) => ({ key: w.key, id: 900 + i })));
  if (added.type !== "NativeNotesAdded") throw new Error("no notes");
  return { ...added, notes: added.notes.map((n, i) => ({ ...n, ...words[i]! })) };
};
const OWN = [
  { key: "wandelen", gloss: "to stroll" },
  { key: "fietsbel", gloss: "bicycle bell", article: "de" },
  { key: "dekbed", gloss: "duvet" },
  { key: "stoep", gloss: "pavement" },
  { key: "zeeziek", gloss: "seasick" },
];
const OWN_ENTRIES = {
  wandelen: [
    { pos: "noun", glosses: ["strolling"], article: "het" },
    { pos: "verb", glosses: ["to stroll, to walk"] },
  ],
  dekbed: [{ pos: "noun", glosses: ["duvet"], article: "de/het" }],
  stoep: [{ pos: "noun", glosses: ["pavement"], article: null }],
  zeeziek: [{ pos: "adj", glosses: ["seasick"] }],
} as unknown as Dictionary;

describe("cards of the learner's own", () => {
  const keys = OWN.map((w) => w.key);
  const alone = ["", NO, NO, NO];
  const nobodyKnows = (w: string) => ["", here(w), here(w), here(w)];
  const bell = expected("fietsbel", "de", false, true);

  it.each([false, true])("with the dictionary (a text has them as nouns: %s)", async (tagged) => {
    const asked = await written([], keys, OWN_ENTRIES, { tagged, own: ownCards(OWN) });
    expect(Object.fromEntries(keys.map((k) => [k, answers(asked.get(k), k)]))).toEqual({
      wandelen: alone,
      fietsbel: bell,
      dekbed: ["", also("dekbed"), also("dekbed"), here("dekbed")],
      stoep: nobodyKnows("stoep"),
      zeeziek: alone,
    });
  });

  it("without a server, where a text has them as nouns", async () => {
    const asked = await written([], keys, {}, { tagged: true, own: ownCards(OWN) });
    expect(Object.fromEntries(keys.map((k) => [k, answers(asked.get(k), k)]))).toEqual({
      wandelen: alone,
      fietsbel: bell,
      dekbed: nobodyKnows("dekbed"),
      stoep: nobodyKnows("stoep"),
      zeeziek: nobodyKnows("zeeziek"),
    });
  });
});
