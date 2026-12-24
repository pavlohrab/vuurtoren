import type { AnalyzedToken, LearnerModel } from "@app/core";
import { contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { failOnce } from "@app/db/testing";
import type { NlpClient } from "@app/nlp-client";
import { describe, expect, it, vi } from "vitest";
import { createLiveExtras } from "./liveExtras.js";
import { createLiveStories } from "./liveStories.js";
import { coverArtworkFor } from "./coverArtwork.js";
import { createNewsSource, newsTextId } from "./news.js";
import fixture from "./news.fixture.json";
import storyFixture from "./story.fixture.json";
import {
  type BundledStory,
  STORY_LEVELS,
  loadShelf,
  loadStories,
  shelfCovers,
  storyCovers,
  storyEnglish,
  markFoundLevel,
  readStartLevel,
  storyRows,
  writeStartLevel,
  storyToStart,
  firstStoryFor,
  nextStory,
  storySlugOf,
} from "./stories.js";

/** Naive analysis: a token per word or full stop, a sentence ends at a full stop. */
function analyse(text: string): AnalyzedToken[] {
  const out: AnalyzedToken[] = [];
  let sent = 0;
  for (const m of text.matchAll(/\p{L}+|[.]/gu)) {
    const word = m[0] !== ".";
    out.push({
      i: out.length,
      text: m[0],
      lemma: m[0].toLowerCase(),
      alt_lemmas: [],
      pos: word ? "NOUN" : "PUNCT",
      morph: "",
      dep: "",
      head: out.length,
      sent,
      start: m.index,
      end: m.index + m[0].length,
      is_word: word,
      is_propn: m[0] === "Sam",
      is_num: false,
      particle_of: null,
      zipf: 5,
    });
    if (!word) sent += 1;
  }
  return out;
}

function story(over: Partial<BundledStory> & { content: string }): BundledStory {
  return {
    slug: "s",
    title: "S",
    level: "A1",
    words: 0,
    summary: "",
    kind: "original",
    licence: "CC BY-SA 4.0",
    review: "needs-native-review",
    sentences: [],
    analyzerVersion: "a1-test",
    tokens: analyse(over.content),
    ...over,
  };
}

const known = (...keys: string[]): LearnerModel =>
  new Map(keys.map((k) => [k, { state: "known" as const, pKnown: 1 }]));

describe("stories", () => {
  it("reads the slug of a story's source ref only", () => {
    expect(storySlugOf("story:klaas-vaak")).toBe("klaas-vaak");
    expect(storySlugOf("course:x:1")).toBeNull();
    expect(storySlugOf(undefined)).toBeNull();
  });

  it("gives each analysed sentence the English of the lines that start in it", () => {
    const content = "Sam slaapt. Hij droomt.\n\nHet is dag.";
    const s = story({
      content,
      sentences: [
        [0, 11, "Sam is asleep."],
        [12, 23, "He is dreaming."],
        [25, 36, "It is day."],
      ],
    });
    expect([...storyEnglish(s, content, analyse(content))]).toEqual([
      [0, "Sam is asleep."],
      [1, "He is dreaming."],
      [2, "It is day."],
    ]);
    // An analysis that joins two lines into one sentence gets both lines.
    const joined = analyse(content).map((t) => (t.sent === 1 ? { ...t, sent: 0 } : t));
    expect(storyEnglish(s, content, joined).get(0)).toBe("Sam is asleep. He is dreaming.");
    // Another text gets nothing.
    expect(storyEnglish(s, "Iets anders.", analyse("Iets anders.")).size).toBe(0);
  });

  it("groups covers by level, A1 first, with the learner's coverage and a stretch mark", () => {
    const easy = story({ slug: "easy", level: "A1", content: "Sam slaapt." });
    const hard = story({ slug: "hard", level: "B1", content: "Het onweer raast." });
    const mid = story({ slug: "mid", level: "A2", content: "Sam slaapt niet." });
    const covers = storyCovers([hard, easy, mid], known("slapen", "slaapt", "niet"), [
      { id: "t1", sourceRef: "story:mid" },
      { id: "t2", sourceRef: "talk:1" },
    ]);
    const by = Object.fromEntries(covers.map((c) => [c.slug, c]));
    // Names are not counted: "Sam slaapt" is all known.
    expect(by.easy).toMatchObject({ coverage: 1, stretch: false, textId: null });
    expect(by.mid).toMatchObject({ coverage: 1, textId: "t1" });
    // No card for any word of "Het onweer raast": only the guess from frequency (A1).
    expect(by.hard).toMatchObject({ stretch: true });
    expect(by.hard!.coverage).toBeLessThan(0.5);
    expect(storyRows(covers).map((r) => [r.name, r.covers.map((c) => c.slug)])).toEqual([
      // One story is no choice: "Your level" only from two.
      ["A2", ["mid"]],
      ["A1", ["easy"]],
      ["B1", ["hard"]],
    ]);
    // The story to start with: the learner's level, not opened yet.
    expect(storyToStart(covers)).toBeNull();
    const beginner = storyCovers([hard, easy, mid], known(), []);
    expect(storyRows(beginner)[0]?.name).toBe("A1 · Start here");
    expect(storyToStart(beginner)?.slug).toBe("easy");
    // The level the check found: its first story, and its shelf first as "Start here".
    expect(firstStoryFor("A2", beginner)).toBe("mid");
    expect(firstStoryFor("A1", beginner)).toBe("easy");
    expect(storyToStart(beginner, "A2")?.slug).toBe("mid");
    expect(storyRows(beginner, "A2").map((r) => r.name)).toEqual(["A2 · Start here", "A1", "B1"]);
    // Start reading opened that story: the shelf stays "Start here" until coverage catches up.
    const opened = beginner.map((c) => (c.slug === "mid" ? { ...c, textId: "t9" } : c));
    expect(storyRows(opened, "A2")[0]?.name).toBe("A2 · Start here");
    // An A1 result, or none, is what it was.
    expect(storyRows(beginner, "A1")[0]?.name).toBe("A1 · Start here");
    expect(storyToStart(beginner, "A1")?.slug).toBe("easy");
    // Once a story of that level is open, the shelf is "Your level" (with a choice) or just the level.
    expect(storyRows(covers, "A2")[0]?.name).toBe("A2");
    // After a text, the next story: the level's unread one, then the next level up, then below.
    expect(nextStory(covers)?.slug).toBe("hard");
    expect(nextStory(beginner)?.slug).toBe("easy");
    // The level the check found counts as the learner's level here too.
    expect(nextStory(beginner, "A2")?.slug).toBe("mid");
    expect(nextStory(beginner, "A1")?.slug).toBe("easy");
  });

  it("the first story has the level that was said, also for who knows more words", () => {
    const easy = story({ slug: "easy", level: "A2", content: "Sam slaapt." });
    const hard = story({ slug: "hard", level: "B1", content: "Sam slaapt niet." });
    const none = storyCovers([easy, hard], known("slapen", "slaapt", "niet"), []);
    expect(storyToStart(none)?.slug).toBe("hard");
    expect(storyToStart(none, "A2")?.slug).toBe("easy");
    expect(nextStory(none, "A2")?.slug).toBe("easy");
    expect(storyRows(none, "A2")[0]?.level).toBe("A2");
    // Once they read, the level goes up with the words.
    const read = storyCovers([easy, hard], known("slapen", "slaapt", "niet"), [
      { id: "t1", sourceRef: "story:easy" },
    ]);
    expect(nextStory(read, "A2")?.slug).toBe("hard");
  });

  it("a level the app found holds nothing back: the words known count", () => {
    const easy = story({ slug: "easy", level: "A2", content: "Sam slaapt." });
    const hard = story({ slug: "hard", level: "B1", content: "Sam slaapt niet." });
    const covers = storyCovers([easy, hard], known("slapen", "slaapt", "niet"), []);
    markFoundLevel("A2");
    expect(storyToStart(covers, "A2")?.slug).toBe("hard");
    expect(storyRows(covers, "A2")[0]?.level).toBe("B1");
    // It is still where someone who knows fewer words begins.
    expect(storyToStart(storyCovers([easy, hard], known(), []), "A2")?.slug).toBe("easy");
    // Another level was said since, here or on another device.
    expect(storyToStart(storyCovers([easy, hard], known("slapen"), []), "B1")?.slug).toBe("hard");
    markFoundLevel(null);
    expect(storyToStart(covers, "A2")?.slug).toBe("easy");
  });

  it("bundles every level, with one English line per Dutch sentence", async () => {
    const list = await loadStories();
    for (const level of STORY_LEVELS) {
      expect(list.filter((s) => s.level === level).length).toBeGreaterThanOrEqual(3);
    }
    for (const s of list) {
      expect(s.sentences.length).toBeGreaterThan(0);
      for (const [a, b, en] of s.sentences) {
        expect(s.content.slice(a, b).trim()).not.toBe("");
        expect(en).not.toBe("");
      }
      // The bundled analysis gives every line its own sentence.
      expect(storyEnglish(s, s.content, s.tokens).size).toBe(s.sentences.length);
      expect(s.tokens.every((t) => t.text === s.content.slice(t.start, t.end))).toBe(true);
    }
  });
});

describe("the first story", () => {
  const bundleShelf = async () => shelfCovers(await loadShelf(), known(), []);
  const a1Shelf = async () => (await bundleShelf()).filter((c) => c.level === "A1");

  it("a new A1 learner is offered De kat van iedereen first", async () => {
    const shelf = await a1Shelf();
    expect(storyToStart(shelf)?.slug).toBe("de-kat-van-iedereen");
    expect(firstStoryFor("A1", shelf)).toBe("de-kat-van-iedereen");
  });

  it("is the pick even as a stretch beside comfortable stories", async () => {
    const shelf = (await a1Shelf()).map((c) => ({
      ...c,
      stretch: c.slug === "de-kat-van-iedereen",
    }));
    expect(storyToStart(shelf)?.slug).toBe("de-kat-van-iedereen");
  });

  it("the folktale stays in the Library", async () => {
    expect((await a1Shelf()).map((c) => c.slug)).toContain("de-koe-op-de-toren");
  });

  it("once De kat is opened, the old rule picks the next", async () => {
    const shelf = (await a1Shelf()).map((c) =>
      c.slug === "de-kat-van-iedereen" ? { ...c, textId: "t1" } : c,
    );
    expect(storyToStart(shelf)?.slug).toBe("de-koe-op-de-toren");
  });

  it("a found level above A1 keeps its first story", async () => {
    expect(firstStoryFor("A2", await bundleShelf())).toBe("de-witte-wieven");
  });
});

describe("opening a story", () => {
  it("the level of the profile comes first, and the one of this device while there is none", async () => {
    localStorage.clear();
    let synced: "A2" | null = "A2";
    const live = createLiveStories({
      repo: await createRepository(await createNodeDriver()),
      model: async () => known(),
      lang: async () => "nl",
      stories: async () => [story({ slug: "klaas", level: "A1", content: "Sam slaapt." })],
      startLevel: async () => synced,
    });
    expect(readStartLevel()).toBeNull();
    await live.services.storyShelf();
    expect(readStartLevel()).toBe("A2");
    writeStartLevel("B1");
    expect(readStartLevel()).toBe("A2");
    synced = null;
    await live.services.storyShelf();
    expect(readStartLevel()).toBe("B1");
    localStorage.clear();
    expect(readStartLevel()).toBeNull();
  });

  it("a story whose save failed halfway has its level when it is opened again", async () => {
    // The disk fails once, on the story's level, after the text was written.
    const repo = await createRepository(
      failOnce(await createNodeDriver(), (type) => type === "TextMetaUpdated"),
    );
    const s = story({
      slug: "klaas",
      level: "A1",
      title: "Klaas",
      content: "Sam slaapt.",
      sentences: [[0, 11, "Sam is asleep."]],
    });
    const live = createLiveStories({
      repo,
      model: async () => known("slaapt"),
      lang: async () => "nl",
      stories: async () => [s],
    });
    await expect(live.services.openStory("klaas")).rejects.toThrow("Disk is full");
    const id = await live.services.openStory("klaas");
    expect((await repo.listTexts()).map((t) => [t.id, t.level])).toEqual([[id, "A1"]]);
  });

  it("adds it to Your texts once, with its analysis, and finds the same text again", async () => {
    const repo = await createRepository(await createNodeDriver());
    const s = story({
      slug: "klaas",
      level: "A1",
      title: "Klaas",
      content: "Sam slaapt.",
      sentences: [[0, 11, "Sam is asleep."]],
    });
    const live = createLiveStories({
      repo,
      model: async () => known("slaapt"),
      lang: async () => "nl",
      stories: async () => [s],
    });
    const [a, b] = await Promise.all([
      live.services.openStory("klaas"),
      live.services.openStory("klaas"),
    ]);
    expect(b).toBe(a);
    expect(await live.services.openStory("klaas")).toBe(a);
    const texts = await repo.listTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ title: "Klaas", sourceRef: "story:klaas", level: "A1" });
    expect((await repo.getText(a))?.outline).toEqual([]);
    const stored = await repo.getText(a);
    expect(stored?.tokens).toHaveLength(s.tokens.length);
    expect(stored?.analyzerVersion).toBe("a1-test");

    const [cover] = await live.services.storyShelf();
    expect(cover).toMatchObject({ slug: "klaas", textId: a, coverage: 1 });
    expect([...(await live.storyLines(stored!, stored!.tokens!))]).toEqual([[0, "Sam is asleep."]]);
  });

  it("one story is one text on every device; copies made before go, the one read furthest stays", async () => {
    const repo = await createRepository(await createNodeDriver());
    const s = story({
      slug: "klaas",
      level: "A1",
      title: "Klaas",
      content: "Sam slaapt.",
      sentences: [[0, 11, "Sam is asleep."]],
    });
    const live = createLiveStories({
      repo,
      model: async () => known("slaapt"),
      lang: async () => "nl",
      stories: async () => [s],
    });
    expect(await live.services.openStory("klaas")).toBe("story:nl:klaas");
    // Two copies from before, as two devices made them; the second one was read further.
    for (const [id, seg] of [
      ["01JA0000000000000000000001", 0],
      ["01JA0000000000000000000002", 1],
    ] as const) {
      await repo.append({
        type: "TextImported",
        textId: id,
        title: "Klaas",
        lang: "nl",
        source: { kind: "paste", ref: "story:klaas" },
        content: "Sam slaapt.",
      });
      if (seg)
        await repo.append({
          type: "ReadingProgress",
          textId: id,
          segment: seg,
          clozeAccuracy: null,
          lookupsPer100: 0,
        });
    }
    expect(await repo.listTexts()).toHaveLength(3);
    const [cover] = await live.services.storyShelf();
    const left = await repo.listTexts();
    expect(left.map((t) => t.id)).toEqual(["01JA0000000000000000000002"]);
    expect(cover).toMatchObject({ slug: "klaas", textId: "01JA0000000000000000000002" });
  });

  it("a story another device added first opens here with the bundled analysis", async () => {
    const repo = await createRepository(await createNodeDriver());
    const s = story({ slug: "klaas", title: "Klaas", content: "Sam slaapt." });
    // The desktop's TextImported, synced: the text is here, its analysis is not.
    await repo.append({
      type: "TextImported",
      textId: "story:nl:klaas",
      title: "Klaas",
      lang: "nl",
      source: { kind: "paste", ref: "story:klaas" },
      content: "Sam slaapt.",
    });
    const live = createLiveStories({
      repo,
      model: async () => known(),
      lang: async () => "nl",
      stories: async () => [s],
    });
    expect(await live.services.openStory("klaas")).toBe("story:nl:klaas");
    const stored = await repo.getText("story:nl:klaas");
    expect(stored?.tokens).toHaveLength(s.tokens.length);
    expect(stored?.analyzerVersion).toBe("a1-test");
  });

  it("the bundled analysis stored for a synced story never replaces another device's analysis", async () => {
    const s = story({ slug: "klaas", title: "Klaas", content: "Sam slaapt." });
    const imported = {
      type: "TextImported" as const,
      textId: "story:nl:klaas",
      title: "Klaas",
      lang: "nl",
      source: { kind: "paste" as const, ref: "story:klaas" },
      content: "Sam slaapt.",
    };
    // The desktop re-analysed the story with a newer analyzer.
    const desktop = await createRepository(await createNodeDriver());
    await desktop.append(imported);
    await desktop.saveTextAnalysis({
      textId: "story:nl:klaas",
      contentHash: contentHash("Sam slaapt."),
      tokens: s.tokens,
      analyzerVersion: "a2-newer",
    });
    // Later the phone opens the synced story and stores the bundle's.
    const phone = await createRepository(await createNodeDriver());
    await phone.append(imported);
    const live = createLiveStories({
      repo: phone,
      model: async () => known(),
      lang: async () => "nl",
      stories: async () => [s],
    });
    await live.services.openStory("klaas");
    expect((await phone.getText("story:nl:klaas"))?.analyzerVersion).toBe("a1-test");
    // The phone's analysis reaches the desktop: the desktop keeps its own.
    await desktop.saveTextBundle((await phone.textBundle("story:nl:klaas"))!);
    expect((await desktop.getText("story:nl:klaas"))?.analyzerVersion).toBe("a2-newer");
    // The desktop's reaches the phone: the phone takes it.
    await phone.saveTextBundle((await desktop.textBundle("story:nl:klaas"))!);
    expect((await phone.getText("story:nl:klaas"))?.analyzerVersion).toBe("a2-newer");
  });

  it("a synced story whose text differs from the bundle gets no bundled analysis", async () => {
    const repo = await createRepository(await createNodeDriver());
    const s = story({ slug: "klaas", title: "Klaas", content: "Sam slaapt." });
    await repo.append({
      type: "TextImported",
      textId: "story:nl:klaas",
      title: "Klaas",
      lang: "nl",
      source: { kind: "paste", ref: "story:klaas" },
      content: "Sam slaapt niet.",
    });
    const live = createLiveStories({
      repo,
      model: async () => known(),
      lang: async () => "nl",
      stories: async () => [s],
    });
    expect(await live.services.openStory("klaas")).toBe("story:nl:klaas");
    expect((await repo.getText("story:nl:klaas"))?.tokens ?? null).toBeNull();
    expect(
      await live.bundledAnalysis({ content: "Sam slaapt niet.", sourceRef: "story:klaas" }),
    ).toBeNull();
    expect(
      (await live.bundledAnalysis({ content: "Sam slaapt.", sourceRef: "story:klaas" }))?.tokens,
    ).toHaveLength(s.tokens.length);
  });

  it("a story word gets its English from the bundle's word pairs, without a server", async () => {
    const s = story({
      slug: "klaas",
      content: "Sam slaapt.",
      sentences: [[0, 11, "Sam is asleep."]],
      pairs: [[{ nl: [1], en: [2], confidence: 0.9 }]],
    });
    const live = createLiveStories({
      repo: await createRepository(await createNodeDriver()),
      model: async () => known(),
      lang: async () => "nl",
      stories: async () => [s],
    });
    const text = { content: s.content, sourceRef: "story:klaas" };
    expect(await live.storyAlign(text, s.tokens, 1)).toEqual({
      text: "asleep",
      confident: true,
      confidence: 0.9,
    });
    expect(await live.storyAlign(text, s.tokens, 0)).toBeUndefined();
    expect(await live.storyAlign({ content: s.content }, s.tokens, 1)).toBeUndefined();
  });
});

describe("opening the news", () => {
  const DATE = fixture.date;
  const SLUG = fixture.items[0]!.slug;
  const OTHER = "nog-een-bericht";
  const NOW = Date.parse(`${DATE}T20:00:00Z`);

  /**
   * The browser's storage with the day cached and checked just now (no request goes out), or
   * with nothing at all (`empty`).
   */
  function cached(analyzerVersion?: string, opts: { stories?: boolean; empty?: boolean } = {}) {
    const m = new Map<string, string>();
    const extras = analyzerVersion ? { ...fixture.extras, analyzerVersion } : fixture.extras;
    const items = [
      ...fixture.items,
      { ...fixture.items[0]!, slug: OTHER },
      ...(opts.stories ? storyFixture.items : []),
    ];
    if (!opts.empty) {
      m.set(`vuurtoren.news.nl.${DATE}`, JSON.stringify({ ...fixture, extras, items }));
      m.set("vuurtoren.news.nl.checked", String(NOW));
    }
    return {
      m,
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      key: (i: number) => [...m.keys()][i] ?? null,
      get length() {
        return m.size;
      },
    };
  }

  async function setup(
    opts: {
      lang?: string;
      analyzerVersion?: string;
      device?: string;
      stories?: boolean;
      empty?: boolean;
      daily?: boolean;
      /** The disk fails once, on the first event of this type. */
      failOn?: string;
    } = {},
  ) {
    const driver = await createNodeDriver();
    const repo = await createRepository(
      opts.failOn ? failOnce(driver, (type) => type === opts.failOn) : driver,
      opts.device ? { deviceId: opts.device } : {},
    );
    const storage = cached(opts.analyzerVersion, opts);
    const fetched: string[] = [];
    const news = createNewsSource({
      fetch: (async (url: string) => {
        fetched.push(url);
        throw new Error("offline");
      }) as unknown as typeof fetch,
      storage,
      now: () => NOW,
      baseUrl: "https://x/news/nl",
    });
    const live = createLiveStories({
      repo,
      model: async () => known(),
      lang: async () => opts.lang ?? "nl",
      stories: async () => [],
      news,
      ...(opts.daily === undefined ? {} : { daily: () => opts.daily! }),
    });
    return { repo, storage, live, fetched };
  }

  it("opening a news item twice gives one text on the Daily shelf", async () => {
    const { repo, live } = await setup();
    const [a, b] = await Promise.all([
      live.services.openNews(DATE, SLUG),
      live.services.openNews(DATE, SLUG),
    ]);
    expect(b).toBe(a);
    expect(await live.services.openNews(DATE, SLUG)).toBe(a);
    expect(a).toBe(`news:nl:${DATE}:${SLUG}`);
    const texts = await repo.listTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ sourceRef: `news:${DATE}:${SLUG}`, level: "A2" });
    expect((await repo.getText(a))?.outline).toEqual([]);
    const stored = await repo.getText(a);
    expect(stored?.tokens).toHaveLength(fixture.items[0]!.tokens.length);
    expect(stored?.analyzerVersion).toBe(fixture.items[0]!.analyzerVersion);
    const other = await live.services.openNews(DATE, OTHER);
    const shelves = await repo.shelves();
    expect(shelves.map((s) => [s.name, [...s.textIds].sort()])).toEqual([
      ["Daily", [a, other].sort()],
    ]);

    const [day] = await live.services.newsShelf();
    expect(day?.date).toBe(DATE);
    expect(day?.news.find((i) => i.slug === SLUG)).toMatchObject({
      opened: true,
      sources: ["NU.nl"],
      level: "A2",
    });
    expect(day?.stories).toEqual([]);
    // The day's English and pairs read without a server.
    expect((await live.storyLines(stored!, stored!.tokens!)).size).toBeGreaterThan(0);
    expect((await live.storyPairs(stored!, stored!.tokens!)).size).toBeGreaterThan(0);
  });

  it("a news item whose save failed halfway is whole when it is opened again", async () => {
    // The disk fails once, on the item's level and credit, after the text was written.
    const { repo, live } = await setup({ failOn: "TextMetaUpdated" });
    await expect(live.services.openNews(DATE, SLUG)).rejects.toThrow("Disk is full");
    const id = await live.services.openNews(DATE, SLUG);
    expect((await repo.listTexts()).map((t) => [t.id, t.level])).toEqual([[id, "A2"]]);
    expect((await repo.getText(id))?.credit).toBeDefined();
    expect((await repo.shelves()).map((s) => [s.name, s.textIds])).toEqual([["Daily", [id]]]);
  });

  it("a news item another device added first opens here with the bundled analysis", async () => {
    const { repo, live } = await setup();
    const item = fixture.items[0]!;
    const id = `news:nl:${DATE}:${SLUG}`;
    await repo.append({
      type: "TextImported",
      textId: id,
      title: item.title,
      lang: "nl",
      source: { kind: "paste", ref: `news:${DATE}:${SLUG}` },
      content: item.content,
    });
    expect(await live.services.openNews(DATE, SLUG)).toBe(id);
    const stored = await repo.getText(id);
    expect(stored?.tokens).toHaveLength(item.tokens.length);
    expect(stored?.analyzerVersion).toBe(item.analyzerVersion);
  });

  it("a synced news text whose text differs from the day's gets no bundled analysis", async () => {
    const { repo, live } = await setup();
    const id = `news:nl:${DATE}:${SLUG}`;
    await repo.append({
      type: "TextImported",
      textId: id,
      title: "x",
      lang: "nl",
      source: { kind: "paste", ref: `news:${DATE}:${SLUG}` },
      content: "Iets anders.",
    });
    expect(await live.services.openNews(DATE, SLUG)).toBe(id);
    expect((await repo.getText(id))?.tokens ?? null).toBeNull();
  });

  it("a news text's bundled analysis is the day's, only for the day's text", async () => {
    const { live } = await setup();
    const item = fixture.items[0]!;
    const ref = `news:${DATE}:${SLUG}`;
    expect(
      (await live.bundledAnalysis({ content: item.content, sourceRef: ref }))?.tokens,
    ).toHaveLength(item.tokens.length);
    expect(await live.bundledAnalysis({ content: "Iets anders.", sourceRef: ref })).toBeNull();
    expect(await live.bundledAnalysis({ content: item.content })).toBeNull();
  });

  it("the same item opened on two devices has the same text id", async () => {
    const one = await setup();
    const two = await setup();
    expect(await one.live.services.openNews(DATE, SLUG)).toBe(
      await two.live.services.openNews(DATE, SLUG),
    );
  });

  it("two devices that open their first news item make one Daily shelf after sync", async () => {
    const one = await setup({ device: "phone" });
    const two = await setup({ device: "laptop" });
    const id = await one.live.services.openNews(DATE, SLUG);
    expect(await two.live.services.openNews(DATE, SLUG)).toBe(id);
    await two.repo.importEvents(await one.repo.exportEvents());
    await one.repo.importEvents(await two.repo.exportEvents(undefined, undefined, "laptop"));
    for (const { repo } of [one, two]) {
      expect(await repo.listTexts()).toHaveLength(1);
      expect((await repo.shelves()).map((s) => [s.id, s.name, s.textIds])).toEqual([
        ["news:nl", "Daily", [id]],
      ]);
    }
  });

  it("a renamed Daily shelf still gets the news", async () => {
    const { repo, live } = await setup();
    const a = await live.services.openNews(DATE, SLUG);
    await repo.append({ type: "ShelfRenamed", shelfId: "news:nl", name: "Nieuws" });
    const b = await live.services.openNews(DATE, OTHER);
    const shelves = await repo.shelves();
    expect(shelves.map((s) => [s.id, s.name, [...s.textIds].sort()])).toEqual([
      ["news:nl", "Nieuws", [a, b].sort()],
    ]);
  });

  it("a deleted Daily shelf is not made again; the news opens unshelved", async () => {
    const { repo, live } = await setup();
    await live.services.openNews(DATE, SLUG);
    await repo.append({ type: "ShelfDeleted", shelfId: "news:nl" });
    const b = await live.services.openNews(DATE, OTHER);
    expect(await repo.getText(b)).not.toBeNull();
    expect(await repo.shelves()).toEqual([]);
  });

  it("a news text whose day is no longer cached still reads; extras are made the normal way", async () => {
    const { repo, storage, live } = await setup();
    const id = await live.services.openNews(DATE, SLUG);
    storage.removeItem(`vuurtoren.news.nl.${DATE}`);
    const stored = await repo.getText(id);
    expect(stored?.tokens?.length).toBeGreaterThan(0);
    expect(await live.bundledFor(stored!.sourceRef)).toBeNull();
    expect(await live.storyGrammar(stored!, stored!.tokens!)).toBeNull();

    let asked = 0;
    // Some English comes back: extras where every sentence is rejected are not saved.
    const client = {
      async pairs(items: { text: string }[]) {
        asked++;
        return items.map((it) => ({ text: it.text, translation: "EN", words: [], pairs: [] }));
      },
      async align() {
        return [];
      },
    } as unknown as NlpClient;
    const extras = createLiveExtras({
      repo,
      nlp: async () => client,
      dictionary: { seedSentences: () => undefined },
      bundledFor: live.bundledFor,
      pauseMs: 0,
    });
    extras.fillLater();
    await vi.waitFor(async () => expect(await repo.textExtras(id)).not.toBeNull());
    expect(asked).toBe(1);
  });

  it("the credit of an opened news text stays once its day has left the cache, and syncs", async () => {
    const one = await setup({ device: "phone" });
    const id = await one.live.services.openNews(DATE, SLUG);
    const ref = (await one.repo.getText(id))!.sourceRef!;
    const credit = { kind: "news", date: DATE, sources: fixture.items[0]!.sources };
    one.storage.removeItem(`vuurtoren.news.nl.${DATE}`);
    expect(await one.live.services.newsItem(ref)).toEqual(credit);
    // Another device that never cached the day.
    const two = await setup({ device: "laptop" });
    two.storage.removeItem(`vuurtoren.news.nl.${DATE}`);
    await two.repo.importEvents(await one.repo.exportEvents());
    expect(await two.live.services.newsItem(ref)).toEqual(credit);
  });

  it("a news text keeps its credit when the profile language is another one", async () => {
    const { repo, storage, live } = await setup();
    const id = await live.services.openNews(DATE, SLUG);
    const ref = (await repo.getText(id))!.sourceRef!;
    storage.removeItem(`vuurtoren.news.nl.${DATE}`);
    const uk = createLiveStories({
      repo,
      model: async () => known(),
      lang: async () => "uk",
      stories: async () => [],
    });
    expect(await uk.services.newsItem(ref)).toEqual({
      kind: "news",
      date: DATE,
      sources: fixture.items[0]!.sources,
    });
  });

  it("an item with another analyzerVersion opens without pairs or grammar", async () => {
    const { repo, live } = await setup({ analyzerVersion: "a1-newer" });
    const id = await live.services.openNews(DATE, SLUG);
    const stored = (await repo.getText(id))!;
    expect(stored.tokens).toHaveLength(fixture.items[0]!.tokens.length);
    expect(await live.storyPairs(stored, stored.tokens!)).toEqual(new Map());
    expect(await live.storyGrammar(stored, stored.tokens!)).toBeNull();
    // The day's English still reads.
    expect((await live.storyLines(stored, stored.tokens!)).size).toBeGreaterThan(0);
  });

  it("newsShelf splits a day into its news and its stories", async () => {
    const { live } = await setup({ stories: true });
    const [day, ...rest] = await live.services.newsShelf();
    expect(rest).toEqual([]);
    expect(day?.date).toBe(DATE);
    expect(day?.news.map((i) => i.slug)).toEqual([SLUG, OTHER]);
    expect(day?.stories.map((i) => [i.slug, i.level, i.sources])).toEqual([
      ["verhaal-2026-12-04-a2", "A2", []],
      ["verhaal-2026-12-04-b1", "B1", []],
    ]);
    expect(day?.stories[0]).toMatchObject({ title: "Soep voor Els", opened: false });
  });

  it("a daily card's cover artwork is the one the library gives the opened text", async () => {
    const { repo, live } = await setup({ stories: true });
    const [day] = await live.services.newsShelf();
    const cards = [...day!.news, ...day!.stories];
    for (const c of cards) await live.services.openNews(c.date, c.slug);
    // As liveTexts.listTexts computes it: the stored text and its first 800 characters.
    const texts = await repo.listTexts({ includeCoverSample: true });
    for (const c of cards) {
      const t = texts.find((x) => x.id === newsTextId("nl", c.date, c.slug))!;
      expect(c.coverArtwork).toBeTypeOf("number");
      expect(c.coverArtwork).toBe(coverArtworkFor(t, t.coverSample).coverArtwork);
    }
  });

  it("a story opens like news, at its level, on the Daily shelf, with a story credit", async () => {
    const { repo, live } = await setup({ stories: true });
    const slug = "verhaal-2026-12-04-b1";
    const id = await live.services.openNews(DATE, slug);
    expect(id).toBe(`news:nl:${DATE}:${slug}`);
    const [text] = await repo.listTexts();
    expect(text).toMatchObject({ sourceRef: `news:${DATE}:${slug}`, level: "B1" });
    expect((await repo.shelves()).map((s) => [s.id, s.name, s.textIds])).toEqual([
      ["news:nl", "Daily", [id]],
    ]);
    expect(await live.services.newsItem(`news:${DATE}:${slug}`)).toEqual({
      kind: "story",
      date: DATE,
      sources: [],
    });
    expect((await live.services.newsShelf())[0]?.stories[1]?.opened).toBe(true);
  });

  it("a story's credit comes from the cached day when none is stored", async () => {
    const { live } = await setup({ stories: true });
    expect(await live.services.newsItem(`news:${DATE}:verhaal-2026-12-04-a2`)).toEqual({
      kind: "story",
      date: DATE,
      sources: [],
    });
    expect(await live.services.newsItem(`news:${DATE}:${SLUG}`)).toMatchObject({ kind: "news" });
  });

  it("with Daily switched off, newsShelf is empty and asks the data host nothing", async () => {
    const off = await setup({ empty: true, daily: false });
    expect(await off.live.services.newsShelf()).toEqual([]);
    expect(off.fetched).toEqual([]);
    // Switched on, the same source asks again.
    const on = await setup({ empty: true, daily: true });
    await on.live.services.newsShelf();
    expect(on.fetched.map((u) => u.replace(/\?.*$/, ""))).toEqual(["https://x/news/nl/index.json"]);
  });

  it("newsShelf is empty for a Ukrainian learner", async () => {
    const { live } = await setup({ lang: "uk" });
    expect(await live.services.newsShelf()).toEqual([]);
  });
});
