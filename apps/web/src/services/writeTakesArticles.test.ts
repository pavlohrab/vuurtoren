/** Write takes every noun of the starter list alone and with each article that is right in Dutch. */
import { type StarterWord, starterKey, starterKeys } from "@app/anki";
import { type Exercise, type StopLevel, checkAnswer } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "./starterSeconds.fixture.json" with { type: "json" };
import type { Dictionary } from "./liveDictionary.js";
import { loadStarterWords } from "./starterWords.js";
import { AT_9, DAY, answered, closeAll, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

const entries = fixture.entries as unknown as Dictionary;
/** What the pack says of a noun that the fixture has no entry of. */
const nounEntry = (w: StarterWord): Dictionary[string] =>
  [{ pos: "noun", glosses: [w.gloss], article: w.article ?? null }] as Dictionary[string];

/** Second meanings with both articles by the dictionary. */
const BOTH = new Set(["sloop", "pony"]);

async function written(
  list: StarterWord[],
  keys: string[],
  dictionary: Dictionary,
): Promise<Map<string, Exercise>> {
  const kit = await todaySetup({
    starter: list,
    events: keys.map((key, i) => answered(key, AT_9 - 9 * DAY + i)),
    practice: {
      starter: { words: async () => list, stop: async (): Promise<StopLevel> => "B1" },
      dictionary: async () => dictionary,
      dictionaryHere: async () => ({ found: dictionary, pack: true }),
    },
  });
  const asked = await kit.services.startPractice!({ kinds: ["write"], size: keys.length });
  return new Map(asked.filter((e) => e.kind === "write").map((e) => [e.key, e]));
}
const right = (e: Exercise, answer: string) => checkAnswer(e, answer).correct;

for (const online of [false, true])
  describe(online ? "with the dictionary" : "without a server", () => {
    it("takes every second meaning as it is said, and no article for one that is no noun", async () => {
      const list = (await loadStarterWords()).filter((w) => w.second);
      const asked = await written(
        list,
        list.map((w) => starterKeys(w)[1]!),
        online ? entries : {},
      );
      const refused: string[] = [];
      const taken: string[] = [];
      for (const w of list) {
        const e = asked.get(starterKeys(w)[1]!);
        if (!e) {
          refused.push(`${w.word}: not asked`);
          continue;
        }
        const { article } = w.second!;
        const says = BOTH.has(w.word) ? ["de", "het"] : article ? [article] : [];
        for (const answer of [w.word, ...says.map((a) => `${a} ${w.word}`)])
          if (!right(e, answer)) refused.push(answer);
        if (!article)
          for (const a of ["de", "het", "een"])
            if (right(e, `${a} ${w.word}`)) taken.push(`${a} ${w.word}`);
      }
      expect(refused).toEqual([]);
      expect(taken).toEqual([]);
    }, 120_000);

    it("takes every noun of the list alone and with its article", async () => {
      const list = (await loadStarterWords()).filter((w) => w.pos === "noun");
      const dictionary = Object.fromEntries(
        list.map((w) => [w.word, entries[w.word] ?? nounEntry(w)]),
      );
      const asked = await written(list, list.map(starterKey), online ? dictionary : {});
      const refused: string[] = [];
      for (const w of list) {
        const e = asked.get(starterKey(w));
        if (!e) {
          refused.push(`${w.word}: not asked`);
          continue;
        }
        const says = w.article ? w.article.split("/") : w.word === "AI" ? ["de"] : [];
        for (const answer of [w.word, ...says.map((a) => `${a} ${w.word}`)])
          if (!right(e, answer)) refused.push(answer);
      }
      expect(refused).toEqual([]);
    }, 120_000);

    it("takes “een paar” for a few, and names it so", async () => {
      const list = (await loadStarterWords()).filter((w) => w.second);
      const key = starterKeys(list.find((w) => w.word === "paar")!)[1]!;
      const e = (await written(list, [key], online ? entries : {})).get(key)!;
      expect(checkAnswer(e, "een paar")).toEqual({ correct: true });
      expect(e.answer).toBe("een paar");
      expect(right(e, "paar")).toBe(true);
      expect(right(e, "het paar")).toBe(true);
    });
  });
