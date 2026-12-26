/** The article of a starter noun on a device without a server, a dictionary or texts. */
import { type StarterWord, starterKey } from "@app/anki";
import type { Exercise, StopLevel } from "@app/core";
import { afterEach, describe, expect, it } from "vitest";
import { loadStarterWords } from "./starterWords.js";
import { closeAll, todaySetup } from "./todayTestKit.js";

afterEach(closeAll);

/** A new learner with 500 words of the list, and nothing else that knows a word. */
async function alone(from = 0) {
  const list = (await loadStarterWords()).slice(from, from + 500);
  const kit = await todaySetup({
    starter: list,
    practice: {
      starter: { words: async () => list, stop: async (): Promise<StopLevel> => "A1" },
      dictionary: async () => ({}),
    },
  });
  return { list, kit };
}

const single = (w: StarterWord) => w.article === "de" || w.article === "het";

describe("without a server", () => {
  it("every noun of the list has its article, and no other word has one", async () => {
    const { list, kit } = await alone();
    const names = await kit.practice.wordNames(list.map(starterKey));
    expect(list.filter(single).length).toBeGreaterThan(100);
    expect(names).toEqual(
      list.map((w) => (single(w) ? `${w.article} ${starterKey(w)}` : starterKey(w))),
    );
  });

  it("the first lesson shows a new noun with its article", async () => {
    // The most common words of all have no nouns among them.
    const { list, kit } = await alone(500);
    const byKey = new Map(list.map((w) => [starterKey(w), w]));
    const { exercises } = (await kit.services.startToday())!;
    const wordOf = (x: Exercise) => byKey.get(x.key);
    const met = exercises.filter((x) => x.kind === "meet");
    expect(met.some((x) => single(wordOf(x)!))).toBe(true);
    for (const x of met) {
      const w = wordOf(x)!;
      expect(x.prompt.text).toBe(single(w) ? `${w.article} ${w.word}` : w.word);
    }
    for (const x of exercises.filter((x) => x.kind === "gender")) {
      expect(x.prompt.text).toBe(wordOf(x)!.word);
      expect(x.answer).toBe(wordOf(x)!.article);
    }
  });

  it("a card for another word that is written the same gets no article", async () => {
    const list = [{ rank: 1, word: "arm", pos: "noun", article: "de", gloss: "arm" }];
    const kit = await todaySetup({
      starter: [{ rank: 1, word: "arm", pos: "adjective", gloss: "poor" }],
      practice: {
        starter: { words: async () => list, stop: async (): Promise<StopLevel> => "A1" },
        dictionary: async () => ({}),
      },
    });
    expect(await kit.practice.wordNames(["arm"])).toEqual(["arm"]);
  });
});
