/** The pile of new words to sort: one list, and its number. */
import { addStarterWords, starterBand, starterKey, starterLevelOfRank } from "@app/anki";
import {
  type LanguageProfile,
  defaultProfile,
  levelKnown,
  rungCounts,
  splitMeaningKey,
} from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { createLiveServices } from "../../services/live.js";
import { loadStarterWords } from "../../services/starterWords.js";
import { answered, cards } from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { loadPile, toSort, useToSort } from "./wordPiles.js";
import { loadLevels } from "./levelData.js";
import { saveAnswer } from "./WordStack.js";

const DAY = 86_400_000;
const ALL = { from: 0, size: 100_000 };

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const repo of open.splice(0)) await repo.close();
});

/** A learner at A2 with an empty app, on the real word list. */
async function setup(profile: Partial<LanguageProfile> = {}) {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  open.push(repo);
  await repo.append({
    type: "LanguageProfileSet",
    profile: { ...defaultProfile("nl", [], "native"), starterFrom: 3, ...profile },
  });
  const services = createLiveServices(repo);
  return { repo, services };
}

/** The words of A2, the most common first. */
async function a2() {
  const words = (await loadStarterWords()).filter(
    (w) => starterBand(starterLevelOfRank(w.rank)) === "A2",
  );
  return [...new Set(words.sort((a, b) => a.rank - b.rank).map(starterKey))];
}
const keysOf = async (s: AppServices, pile: Parameters<typeof loadPile>[1]) =>
  (await loadPile(s, pile, ALL)).map((c) => c.key);
const known = (key: string, id: number) =>
  cards([{ key, id, due: Date.now() + 40 * DAY, lastReview: Date.now() - DAY, stability: 60 }]);

describe("the new words to sort", () => {
  it("the count is the number of cards you can sort", async () => {
    const { repo, services } = await setup();
    const level = await a2();
    const [first, second] = level;
    await repo.append(known(first!, 7000));
    await repo.append({ type: "WordStateSet", lang: "nl", key: second!, state: "ignored" });
    const sort = (await toSort(services))!;
    expect(sort).toEqual({ pile: "stop:A2", count: level.length - 2 });
    expect(await keysOf(services, sort.pile)).toEqual(level.slice(2));
  });

  it("more than 200 are counted in full, and every page of them comes once", async () => {
    const { services } = await setup();
    const { pile, count } = (await toSort(services))!;
    expect(count).toBeGreaterThan(200);
    const pages: string[] = [];
    for (let from = 0; ; from += 200) {
      const page = await loadPile(services, pile, { from, size: 200 });
      pages.push(...page.map((c) => c.key));
      if (page.length < 200) break;
    }
    expect(pages).toEqual(await a2());
    expect(pages).toHaveLength(count);
  });

  it("a card has the article and the English of the word list", async () => {
    const { services } = await setup();
    const word = (await loadStarterWords()).find((w) => w.rank > 1000 && w.article === "de")!;
    const card = (await loadPile(services, "stop:A2", ALL)).find((c) => c.key === starterKey(word));
    expect(card).toMatchObject({ article: "de", gloss: word.gloss });
  });

  it("a word answered in the pile leaves the count by one, and Undo brings it back", async () => {
    const { repo, services } = await setup();
    // A word with a new card, and one the app does not have yet.
    const list = (await loadStarterWords()).filter((w) => starterKey(w) !== "" && w.rank > 1000);
    const held = list[0]!;
    await addStarterWords((e) => repo.append(e), {
      lang: "nl",
      words: [held],
      levels: [3],
      held: new Map(),
    });
    const at = async () => (await toSort(services))!.count;
    const all = await at();
    expect(all).toBe((await a2()).length);
    const [one, two, three] = await keysOf(services, "stop:A2");
    expect(one).toBe(starterKey(held));

    const { undo } = await services.markKnown(await services.inspectWord(one!));
    expect(await at()).toBe(all - 1);
    await services.undoKnown!(undo!);
    expect(await at()).toBe(all);

    await saveAnswer(services, await services.inspectWord(one!), "learn", undefined);
    expect(await at()).toBe(all - 1);
    await saveAnswer(services, await services.inspectWord(two!), "learn", undefined);
    expect(await at()).toBe(all - 2);
    await saveAnswer(services, await services.inspectWord(three!), "known", undefined);
    expect(await at()).toBe(all - 3);
    expect(await keysOf(services, "stop:A2")).toHaveLength(all - 3);
  });

  it("a word that a sync brings leaves the count", async () => {
    const { repo, services } = await setup();
    const all = (await toSort(services))!.count;
    await repo.append(known((await a2())[5]!, 7000));
    expect((await toSort(services))!.count).toBe(all - 1);
    expect(await keysOf(services, "stop:A2")).toHaveLength(all - 1);
  });

  it("none with words in Anki", async () => {
    const { services } = await setup({ mode: "connected" });
    expect(await toSort(services)).toBeNull();
  });

  it("an empty level counts 0", async () => {
    const { repo, services } = await setup();
    await repo.appendAll(
      (await a2()).map((key) => ({ type: "WordStateSet", lang: "nl", key, state: "known" })),
    );
    expect(await toSort(services)).toEqual({ pile: "stop:A2", count: 0 });
    expect(await loadPile(services, "stop:A2", ALL)).toEqual([]);
  });

  it("a word you are learning is in its band and not in stop:A2", async () => {
    const { repo, services } = await setup();
    const [first] = await a2();
    await repo.append({ type: "WordStateSet", lang: "nl", key: first!, state: "learning" });
    expect(await keysOf(services, "level:3")).toEqual([first]);
    expect(await keysOf(services, "stop:A2")).not.toContain(first);
  });

  it("a word learned by one of its meanings is not to sort", async () => {
    const { repo, services } = await setup();
    const [first] = await a2();
    await repo.append({
      type: "WordStateSet",
      lang: "nl",
      key: `${first}~other`,
      state: "learning",
    });
    expect(await keysOf(services, "stop:A2")).not.toContain(first);
  });
});

describe("the number of new words on a page", () => {
  const hook = (services: AppServices) => {
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ServicesProvider, { services, children }),
      );
    return renderHook(() => useToSort(), { wrapper }).result;
  };

  it("is not there until it is read, and is null with words in Anki", async () => {
    const own = hook(createMockServices({ latencyMs: 0, native: true }));
    expect(own.current).toBeUndefined();
    await waitFor(() => expect(own.current?.pile).toBe("stop:A2"));
    const anki = hook(createMockServices({ latencyMs: 0 }));
    expect(anki.current).toBeUndefined();
    await waitFor(() => expect(anki.current).toBeNull());
  });

  it("every card of the demo can be answered, and leaves the count", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const { pile, count } = (await toSort(services))!;
    const cards = await loadPile(services, pile, ALL);
    expect(cards).toHaveLength(count);
    const [one, two] = cards;
    const all = (await services.words({ limit: 100_000 })).length;
    const entry = await services.inspectWord(one!.key);
    expect(entry.glosses[0]).toBe(one!.gloss);
    expect(await services.words({ limit: 100_000 })).toHaveLength(all);
    await saveAnswer(services, entry, "known", undefined);
    await saveAnswer(services, await services.inspectWord(two!.key), "learn", undefined);
    expect((await toSort(services))!.count).toBe(count - 2);
  });
});

describe("one number for the words you know", () => {
  const levelsOf = async (services: AppServices) => {
    const sums: Record<string, number> = { A1: 0, A2: 0, B1: 0, B2: 0 };
    for (const p of (await loadLevels(services)).levels) sums[starterBand(p.level)]! += p.known;
    return sums;
  };

  it("Check your level and Progress count the same words", async () => {
    const { repo, services } = await setup();
    const now = Date.now();
    // "huis": right at Understand on 2 days, and no known card. "kat": on one day only.
    const right = (key: string, at: number) => answered(key, at, { kind: "meaning-choice" });
    await repo.appendAll([
      { type: "SettingChanged", key: "start:nl", value: now - 10 * DAY },
      right("huis", now - 3 * DAY),
      right("huis", now - DAY),
      right("kat", now - DAY),
      known("fiets", 7000),
      { type: "WordStateSet", lang: "nl", key: "brug", state: "known" },
      { type: "WordStateSet", lang: "nl", key: "tafel", state: "ignored" },
    ]);
    const rungs = await services.wordRungs();
    const words = await levelsOf(services);
    expect(words).toEqual(
      Object.fromEntries((["A1", "A2", "B1", "B2"] as const).map((l) => [l, levelKnown(rungs, l)])),
    );
    const [understand] = rungCounts(rungs.filter((r) => r.rank !== null));
    expect(Object.values(words).reduce((a, b) => a + b, 0)).toBe(understand);
    expect(understand).toBe(3);
    expect(rungs.map((r) => splitMeaningKey(r.key).lemma)).toContain("kat");
  });
});
