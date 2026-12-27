import { starterKey, starterLevelOfRank } from "@app/anki";
import { beforeAll, describe, expect, it } from "vitest";
import { createMockServices } from "./mock.js";
import type { MockDay } from "./mockToday.js";
import { loadStarterWords } from "./starterWords.js";

const DAYS: MockDay[] = [
  "normal",
  "half",
  "done",
  "first",
  "none",
  "back",
  "kinds",
  "anki",
  "due23",
  "clear",
  "added",
  "firstdone",
  "monday",
];

const demo = (day: MockDay) =>
  createMockServices({
    latencyMs: 0,
    synced: true,
    demoLibrary: true,
    native: day !== "anki",
    day,
  });

/** Everything a visitor can open: the news and stories too. */
async function openAll(s: ReturnType<typeof demo>) {
  for (const item of await s.todayShelf()) await s.openNews(item.date, item.slug);
  for (const day of [0, 1]) {
    const date = new Date(Date.now() - day * 86_400_000).toLocaleDateString("sv");
    for (const slug of [
      "nieuwe-brug-in-utrecht",
      "meer-mensen-met-de-trein",
      "koud-weekend",
      `verhaal-${date}-a1`,
      `verhaal-${date}-a2`,
    ])
      await s.openNews(date, slug).catch(() => {});
  }
}

const levelOf = new Map<string, number>();
beforeAll(async () => {
  for (const w of await loadStarterWords()) {
    const key = starterKey(w);
    if (!levelOf.has(key)) levelOf.set(key, starterLevelOfRank(w.rank));
  }
});

describe.each(DAYS)("the demo's data, day %s", (day) => {
  const first = day === "first" || day === "firstdone";

  it("gives every word a meaning and every noun its article", async () => {
    const s = demo(day);
    await openAll(s);
    const words = await s.words({ limit: 100_000 });
    expect(words.filter((w) => !w.gloss).map((w) => w.key)).toEqual([]);
    const starter = new Map((await loadStarterWords()).map((w) => [starterKey(w), w]));
    // "meer" is "more" here, and a lake in the starter list.
    const nouns = words.filter(
      (w) => w.key !== "meer" && starter.get(w.key)?.pos === "noun" && !w.article,
    );
    expect(nouns.map((w) => w.key)).toEqual([]);
    for (const t of await s.listTexts()) {
      const list = await s.textWords(t.id);
      expect(list.filter((w) => !w.glosses[0]).map((w) => w.key)).toEqual([]);
    }
  });

  it("counts the same words on every page", async () => {
    const s = demo(day);
    if (first) return;
    const sum = await s.learnerSummary();
    const words = await s.words({ limit: 100_000 });
    const known = words.filter((w) => w.state === "known");
    expect(sum.known).toBe(2104);
    expect(known).toHaveLength(2104);
    expect(sum.learning).toBe(331);
    expect(words.filter((w) => w.state === "learning")).toHaveLength(331);
    const inLevels = (...levels: number[]) =>
      known.filter((w) => levels.includes(levelOf.get(w.key) ?? 0)).length;
    expect(inLevels(3, 4)).toBe(652);
    expect(inLevels(1, 2)).toBeGreaterThanOrEqual(800);
    if (day === "anki") return;
    const skills = await s.wordSkills();
    expect(skills?.understand).toBe(2104);
    expect(skills?.total).toBe(2435);
    const goal = await s.wordsGoal();
    expect(goal?.parts[0]).toMatchObject({ level: "A2", have: 652 });
    const due = day === "normal" || day === "monday" ? 49 : null;
    if (due === null) return;
    const today = await s.reviewOverview();
    expect(today).toMatchObject({ due, fresh: 10 });
    // Words → Due holds the cards of the day, due and new, as the app's own does.
    const folder = await s.dueWords();
    expect(folder).toHaveLength(due + 10);
    expect((await s.reviewQueue()).cards).toHaveLength(due + 10);
    // A card that is due is a word being learned; a new one is not learned yet.
    const states = new Map(words.map((w) => [w.key, w.state]));
    const learning = folder.filter((w) => states.get(w.key) === "learning");
    expect(learning).toHaveLength(due);
    expect(folder.filter((w) => states.get(w.key) === "known")).toEqual([]);
    const next = await s.nextReviews();
    const now = Date.now();
    expect(Object.values(next).filter((at) => at <= now)).toHaveLength(0);
    // A word asked today has no later date on its card.
    expect(folder.filter((w) => w.key in next).map((w) => w.key)).toEqual([]);
  });
});

it("writes a name with its capital", async () => {
  const s = demo("normal");
  const keys = (await s.words({ limit: 100_000 })).map((w) => w.key);
  expect(keys).toContain("Amsterdam");
  expect(keys).not.toContain("amsterdam");
});

it("has no suggested words", async () => {
  expect(await demo("normal").suggestedWords()).toEqual([]);
});

it("keeps a heading out of the sentence under it", async () => {
  const s = demo("normal");
  const words = await s.textWords("t-trein");
  expect(words.length).toBeGreaterThan(0);
  for (const w of words) expect(w.sentence).not.toMatch(/\n/);
});

it("counts its month of AI use from today", async () => {
  const usage = await demo("normal").aiUsage();
  expect(usage.month).toBe(new Date().toISOString().slice(0, 7));
});

it("the demo scores Practice's topics the same on Grammar", async () => {
  const demo = createMockServices({ latencyMs: 0, demoLibrary: true });
  const scores = await demo.grammarScores();
  for (const topic of (await demo.slips("today")).topics)
    expect(scores[topic.id]?.percent).toBe(topic.percent);
});

it("the demo's texts have the same ids at every start, so their covers stay", async () => {
  const ids = async () =>
    (await createMockServices({ latencyMs: 0, demoLibrary: true }).listTexts())
      .map((t) => `${t.title} ${t.id} ${t.coverArtwork}`)
      .sort();
  const first = await ids();
  await new Promise((done) => setTimeout(done, 5));
  expect(await ids()).toEqual(first);
});
