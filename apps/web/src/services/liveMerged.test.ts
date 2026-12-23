/** A merged word is one word wherever words are counted. */
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { levelProgress, starterIndex } from "../screens/words/levels.js";
import { createLiveServices } from "./live.js";
import { loadStarterWords } from "./starterWords.js";
import { cards, joinWords } from "./todayTestKit.js";
import type { AppServices } from "./types.js";

const DAY = 86_400_000;

afterEach(() => vi.unstubAllGlobals());

/** Two starter words, each known by its card, in `keys`. */
async function known(keys: readonly string[]) {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  const now = Date.now();
  await repo.append(
    cards(
      keys.map((key, i) => ({
        key,
        id: 7000 + i,
        due: now + 40 * DAY,
        lastReview: now - DAY,
        stability: 60,
      })),
    ),
  );
  return { repo, app: createLiveServices(repo) };
}

describe("two words merged into one", () => {
  it("count once on Progress and in Words", async () => {
    const { repo, app } = await known(["huis", "kat"]);
    expect((await app.learnerSummary()).known).toBe(2);
    await joinWords(repo, "huis", "kat");
    const moved = await repo.nativeWordsNow("nl");
    const [went, stayed] = [...moved][0]!;
    const one = await known([stayed]);
    const after = createLiveServices(repo);
    const summary = await after.learnerSummary();
    expect(summary.known).toBe(1);
    expect(summary.vocabEstimate).toBe((await one.app.learnerSummary()).vocabEstimate);
    expect((await after.knownOverTime(2)).at(-1)!.known).toBe(1);
    expect((await after.words()).map((w) => w.key)).toEqual([stayed]);
    expect((await after.words({ state: "known", limit: 1 })).map((w) => w.key)).toEqual([stayed]);
    expect(await after.words({ state: "known", limit: 1, offset: 1 })).toEqual([]);
    const keys = [went, stayed];
    expect((await after.words({ keys })).map((w) => w.key)).toEqual([stayed]);
    const index = starterIndex(await loadStarterWords());
    const levels = levelProgress(index, await after.words({ keys, withMeanings: true }));
    expect(levels.reduce((n, l) => n + l.known, 0)).toBe(1);
  });

  it.each([
    { what: "its only meaning", others: [], count: 1 },
    { what: "one of its two meanings", others: ["kat~whip"], count: 2 },
  ])("Known words and the chart agree when a word loses $what", async ({ others, count }) => {
    const { repo } = await known(["huis", "kat~pet", ...others]);
    await joinWords(repo, "huis", "kat~pet");
    expect((await repo.nativeWordsNow("nl")).get("kat~pet")).toBe("huis");
    const after = createLiveServices(repo);
    expect((await after.learnerSummary()).known).toBe(count);
    expect((await after.knownOverTime(2)).at(-1)!.known).toBe(count);
  });

  it("a word whose known meaning went counts by the meaning it still has", async () => {
    const { repo } = await known(["huis", "kat~pet"]);
    const now = Date.now();
    await repo.append(
      cards([{ key: "kat~whip", id: 7010, due: now + DAY, lastReview: now - DAY, stability: 2 }]),
    );
    await joinWords(repo, "huis", "kat~pet");
    const after = createLiveServices(repo);
    expect(await after.learnerSummary()).toMatchObject({ known: 1, learning: 1 });
    expect((await after.knownOverTime(2)).at(-1)!.known).toBe(1);
  });

  describe("asked for by the name that went", () => {
    const all = async (app: Pick<AppServices, "words">) => {
      const index = starterIndex(await loadStarterWords());
      const rows = await app.words({ keys: [...index.rank.keys()], withMeanings: true });
      return levelProgress(index, rows).map((l) => l.known);
    };

    it("gives the word that stayed, once, with the names that asked for it", async () => {
      const { repo } = await known(["zijn huis", "huis", "kat"]);
      await joinWords(repo, "zijn huis", "huis", "kat");
      const app = createLiveServices(repo);
      const rows = await app.words({ keys: ["huis", "kat", "boom"] });
      expect(rows.map((w) => [w.key, w.state, w.asked])).toEqual([
        ["zijn huis", "known", ["huis", "kat"]],
      ]);
      const own = await app.words({ keys: ["zijn huis"] });
      expect(own.map((w) => [w.key, w.asked])).toEqual([["zijn huis", undefined]]);
    });

    it.each(["huis", "huis~home"])("keeps %s in the count of its level", async (went) => {
      const { repo, app } = await known(["zijn huis", went]);
      const before = await all(app);
      expect(before[0]).toBe(1);
      await joinWords(repo, "zijn huis", went);
      expect([...(await repo.nativeWordsNow("nl"))]).toEqual([[went, "zijn huis"]]);
      expect(await all(createLiveServices(repo))).toEqual(before);
    });
  });
});
