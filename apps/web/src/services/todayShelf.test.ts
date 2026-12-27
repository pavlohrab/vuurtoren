import { type LearnerModel, type StopLevel, classifyTokens, coverageOf } from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { describe, expect, it } from "vitest";
import { createLiveStories } from "./liveStories.js";
import { type NewsItem, createNewsSource, newsTextId } from "./news.js";
import fixture from "./news.fixture.json";
import { firstLevelOf } from "./startStop.js";
import { createTodayShelf } from "./todayShelf.js";
import type { TodayDataDeps } from "./todayTypes.js";

const DATE = "2026-12-23";
const NOW = new Date(2026, 11, 23, 12).getTime();

const item = (kind: NewsItem["kind"], slug: string, level: NewsItem["level"] = "A2"): NewsItem => ({
  kind,
  date: DATE,
  slug,
  title: slug,
  level,
  words: 90,
  summary: "",
  licence: "",
  review: "",
  content: "Het is mooi weer.",
  sentences: [],
  analyzerVersion: "a",
  tokens: [],
  sources: kind === "news" ? [{ name: "NOS", title: "", url: "" }] : [],
  published: DATE,
});

interface Given {
  stop?: StopLevel;
  /** The stop they moved on to. */
  movedTo?: StopLevel;
  daily?: boolean;
  storyKnown?: number;
  newsKnown?: number;
  items?: NewsItem[];
  /** The share known per slug, before `storyKnown` and `newsKnown`. */
  known?: Record<string, number>;
  /** Text ids in Your texts. */
  texts?: string[];
}

/** What the shelf reads to know where the learner is. */
const route = (to?: StopLevel) => ({
  lang: async () => "nl",
  repo: { routeMoves: async () => (to ? [{ from: "A2", to, at: NOW }] : []) },
});

/** The shelf over the real Daily shelf, with one day of news from memory. */
async function setup(o: Given = {}) {
  const items = o.items ?? [item("story", "verhaal"), item("news", "nieuws")];
  let fetched = 0;
  const stories = createLiveStories({
    repo: {
      listTexts: async () => (o.texts ?? []).map((id) => ({ id })),
      inTurn: <T>(_turn: unknown, ask: () => T) => ask(),
    } as unknown as VuurtorenRepository,
    model: async () => new Map(),
    lang: async () => "nl",
    daily: () => o.daily ?? true,
    news: {
      days: async () => (fetched++, [items]),
      item: async () => null,
    },
  });
  const services = createTodayShelf({
    ...route(o.movedTo),
    services: () => stories.services,
    profile: async () => ({ starterFrom: firstLevelOf(o.stop ?? "A2") }),
    coverageOf: async (_date: string, slug: string) => {
      const kind = items.find((i) => i.slug === slug)!.kind;
      return o.known?.[slug] ?? (kind === "story" ? (o.storyKnown ?? 0) : (o.newsKnown ?? 0));
    },
  } as unknown as TodayDataDeps);
  return { services, fetched: () => fetched };
}

const slugs = async (o: Given) => (await (await setup(o)).services.todayShelf()).map((e) => e.slug);

describe("the Optional shelf", () => {
  it("has the story of the stop the learner moved on to", async () => {
    const items = [item("story", "a2", "A2"), item("story", "b1", "B1")];
    expect(await slugs({ items, storyKnown: 0.96 })).toEqual(["a2"]);
    expect(await slugs({ items, storyKnown: 0.96, movedTo: "B1" })).toEqual(["b1"]);
  });

  it("at A1 a story at 96% known shows, one at 89% does not", async () => {
    const at = async (storyKnown: number) =>
      (await (await setup({ stop: "A1", storyKnown })).services.todayShelf()).map((e) => [
        e.kind,
        e.known,
      ]);
    expect(await at(0.96)).toEqual([["story", 0.96]]);
    expect(await at(0.9)).toEqual([["story", 0.9]]);
    expect(await at(0.89)).toEqual([]);
  });

  it("from A2 the story and the news come whatever their share, B1 too", async () => {
    for (const stop of ["A2", "B1"] as const)
      expect(await slugs({ stop, storyKnown: 0.5, newsKnown: 0.74 })).toEqual([
        "verhaal",
        "nieuws",
      ]);
  });

  it("news shows from A2", async () => {
    const at = async (stop: StopLevel) =>
      (await (await setup({ stop, newsKnown: 0.95 })).services.todayShelf()).some(
        (e) => e.kind === "news",
      );
    expect(await at("A1")).toBe(false);
    expect(await at("A2")).toBe(true);
  });

  it("nothing at B2", async () => {
    const kit = await setup({ stop: "B2", storyKnown: 0.99, newsKnown: 0.99 });
    expect(await kit.services.todayShelf()).toEqual([]);
    expect(kit.fetched()).toBe(0);
  });

  it("a cover says its words, its share and its outlet", async () => {
    const [story, news] = await (
      await setup({ stop: "A2", storyKnown: 0.96, newsKnown: 0.93 })
    ).services.todayShelf();
    expect(story).toEqual({
      coverArtwork: expect.any(Number),
      kind: "story",
      date: DATE,
      slug: "verhaal",
      title: "verhaal",
      level: "A2",
      words: 90,
      minutes: 1,
      known: 0.96,
      sources: [],
      opened: false,
    });
    expect(news!.sources).toEqual(["NOS"]);
  });

  it("says that a text is in Your texts", async () => {
    const [story] = await (
      await setup({ storyKnown: 0.96, texts: [newsTextId("nl", DATE, "verhaal")] })
    ).services.todayShelf();
    expect(story!.opened).toBe(true);
  });

  it("the story comes first, then all the news by the share known", async () => {
    const items = [
      item("news", "n1"),
      item("news", "n2"),
      item("news", "n3"),
      item("news", "n4"),
      item("news", "n5"),
      item("story", "a2"),
      item("story", "b1", "B1"),
    ];
    const known = { n1: 0.5, n2: 0.95, n3: 0.91, n4: 0.99, n5: 0.91, a2: 0.6, b1: 0.6 };
    const news = ["n4", "n2", "n3", "n5", "n1"];
    expect(await slugs({ items, known, stop: "A2" })).toEqual(["a2", ...news]);
    expect(await slugs({ items, known, stop: "B1" })).toEqual(["b1", ...news]);
  });

  it("a day without a story still has its news", async () => {
    expect(await slugs({ items: [item("news", "n1")] })).toEqual(["n1"]);
  });

  it("Daily off fetches nothing", async () => {
    const kit = await setup({ daily: false, storyKnown: 0.99 });
    expect(await kit.services.todayShelf()).toEqual([]);
    expect(kit.fetched()).toBe(0);
  });

  it("words learned the same day move an item up, and its share goes on", async () => {
    const items = [item("news", "n1"), item("news", "n2")];
    const known = { n1: 0.5, n2: 0.7 };
    const { services } = await setup({ items, known });
    const shares = async () => (await services.todayShelf()).map((e) => [e.slug, e.known]);
    expect(await shares()).toEqual([
      ["n2", 0.7],
      ["n1", 0.5],
    ]);
    known.n1 = 0.92;
    expect(await shares()).toEqual([
      ["n1", 0.92],
      ["n2", 0.7],
    ]);
  });
});

/** The Daily shelf over a stored day, with no connection. */
function offline() {
  const day = { ...fixture, date: DATE };
  const stored = new Map([[`vuurtoren.news.nl.${DATE}`, JSON.stringify(day)]]);
  const model: LearnerModel = new Map();
  const turns: string[] = [];
  const news = createNewsSource({
    fetch: () => Promise.reject(new TypeError("offline")),
    storage: {
      getItem: (k) => stored.get(k) ?? null,
      setItem: (k, v) => void stored.set(k, v),
      removeItem: (k) => void stored.delete(k),
      key: (i) => [...stored.keys()][i] ?? null,
      get length() {
        return stored.size;
      },
    },
    now: () => NOW,
    baseUrl: "https://x/news/nl",
  });
  const stories = createLiveStories({
    repo: {
      listTexts: async () => [],
      inTurn: <T>(turn: () => string, ask: () => T) => (turns.push(turn()), ask()),
    } as unknown as VuurtorenRepository,
    model: async () => model,
    lang: async () => "nl",
    news,
  });
  return { stories, news, model, turns };
}

/** Marks every word of the stored items as known. */
async function knowAll({ news, model }: ReturnType<typeof offline>) {
  for (const i of (await news.days()).flat())
    for (const t of i.tokens) model.set(t.lemma, { state: "known", pKnown: 1 });
}

describe("the shelf over the stored news", () => {
  it("the known share of an item is the reader's coverage", async () => {
    const kit = offline();
    const [first] = (await kit.news.days()).flat();
    const share = () => coverageOf(classifyTokens(first!.tokens, kit.model), first!.tokens);
    expect(await kit.stories.newsKnown(DATE, first!.slug)).toBe(share());
    await knowAll(kit);
    expect(await kit.stories.newsKnown(DATE, first!.slug)).toBe(share());
    expect(share()).toBeGreaterThanOrEqual(0.9);
  });

  it("an item that is not on the device is not known", async () => {
    expect(await offline().stories.newsKnown(DATE, "weg")).toBe(0);
  });

  it("shows the stored days without a connection", async () => {
    const kit = offline();
    await knowAll(kit);
    const shelf = createTodayShelf({
      ...route(),
      services: () => kit.stories.services,
      profile: async () => ({ starterFrom: firstLevelOf("A2") }),
      coverageOf: kit.stories.newsKnown,
    } as unknown as TodayDataDeps);
    expect((await shelf.todayShelf()).map((e) => e.kind)).toEqual(["news"]);
  });

  it("reads after what the open screen needs", async () => {
    const kit = offline();
    await kit.stories.services.newsShelf();
    expect(kit.turns).toEqual([]);
    await kit.stories.services.newsShelf({ later: true });
    expect(kit.turns).toEqual(["later"]);
  });
});
