/** A merged word is one word wherever words are counted. */
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { levelProgress, starterIndex } from "../screens/words/levels.js";
import { createLiveServices } from "./live.js";
import { loadStarterWords } from "./starterWords.js";
import { cards, joinWords } from "./todayTestKit.js";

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
});
