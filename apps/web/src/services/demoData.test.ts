import { starterKey, starterLevelOfRank } from "@app/anki";
import { textDifficulty } from "@app/core";
import { beforeAll, describe, expect, it } from "vitest";
import { createMockServices } from "./mock.js";
import { MOCK_EXERCISES } from "./mockPractice.js";
import { storyToStart } from "./stories.js";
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

describe("the demo does what its guide and the app say", () => {
  const demo = (day: MockDay) => createMockServices({ latencyMs: 0, native: true, day });

  it("a new flashcard has I know it, and Undo brings it back", async () => {
    const services = demo("first");
    const before = await services.reviewQueue(undefined, undefined, { today: true });
    const [card] = before.cards;
    expect(card!.newWord).toBeTruthy();
    expect(before.cards.every((c) => c.newWord)).toBe(true);
    const { undo } = await services.keepKnown!(card!.newWord!)();
    const after = await services.reviewQueue(undefined, undefined, { today: true });
    expect(after.cards.map((c) => c.cardId)).toEqual(before.cards.slice(1).map((c) => c.cardId));
    await services.undoKnown!(undo!);
    const back = await services.reviewQueue(undefined, undefined, { today: true });
    expect(back.cards.map((c) => c.cardId)).toEqual(before.cards.map((c) => c.cardId));
  });

  it("a day of which every word is known is done", async () => {
    const services = demo("first");
    const { cards } = await services.reviewQueue(undefined, undefined, { today: true });
    for (const c of cards) await services.keepKnown!(c.newWord!)();
    expect((await services.today())!.progress.finished).toBe(true);
  });

  it("a due card has no I know it, and the new words after the list have", async () => {
    const services = demo("done");
    const ids = await services.moreNewCards();
    const q = await services.reviewQueue({ kind: "new", count: ids.length, ids });
    expect(q.cards.length).toBeGreaterThan(0);
    expect(q.cards.every((c) => c.newWord)).toBe(true);
    const due = await demo("normal").reviewQueue(undefined, undefined, { today: true });
    expect(due.cards.find((c) => !c.isNew)!.newWord).toBeUndefined();
  });

  it("a tile's run asks its own words alone, also while the day's list is open", async () => {
    const services = demo("normal");
    const ids = await services.metCards("practice");
    const q = await services.reviewQueue({ kind: "new", count: ids.length, ids });
    expect(q.cards.map((c) => c.cardId).sort()).toEqual([...ids].sort());
    expect(ids).toHaveLength((await services.slips("practice")).met!.keys.length);
  });

  it("the words you met are gone from their tile once their flashcards are done", async () => {
    const services = demo("normal");
    const ids = await services.metCards("practice");
    expect((await services.slips("practice")).met!.keys).toHaveLength(ids.length);
    await services.answerReview(ids[0]!, 3, 1000);
    expect((await services.slips("practice")).met!.keys).toHaveLength(ids.length - 1);
    for (const id of ids.slice(1)) await services.answerReview(id, 3, 1000);
    expect((await services.slips("practice")).met).toBeNull();
  });

  it("Words you know asks each of its words in a sentence", async () => {
    const services = demo("normal");
    const lesson = await services.startKnownWords();
    expect(lesson).toHaveLength(10);
    for (const e of lesson) {
      expect(e.prompt.sentence).toContain(e.answer);
      expect(e.prompt.text).toBe(e.prompt.sentence!.replace(e.answer, "____"));
      expect(e.prompt.translation).toBeTruthy();
      expect(e.choices).toContain(e.answer);
      expect(new Set(e.choices).size).toBe(4);
    }
  });

  it("the perfect tense stands at the end of its sentence", async () => {
    const perfect = MOCK_EXERCISES.find((e) => e.kind === "perfect")!;
    let n = 0;
    const words = perfect.answer.split(" ");
    expect(perfect.prompt.text.replaceAll("____", () => words[n++]!)).toBe(
      "Hij is naar huis gelopen. (lopen)",
    );
  });
});

describe("the demo's tiles and Today agree with what they open", () => {
  const demo = (day: MockDay) =>
    createMockServices({ latencyMs: 0, native: true, demoLibrary: true, synced: true, day });

  // As the real app (todayShelf.ts): an A1 beginner gets no story that they know less than 90% of.
  it.each(["first", "firstdone"] as const)(
    "shows no story part on the first day: %s",
    async (d) => {
      expect(await demo(d).todayShelf()).toEqual([]);
    },
  );

  it("Your mistakes and the words you met give one exercise for each word they count", async () => {
    const s = demo("normal");
    const { mistakes, met } = await s.slips("today");
    for (const slip of [mistakes!, met!]) {
      const asked = await s.startPractice({ keys: slip.keys, size: slip.keys.length });
      expect(asked.map((e) => e.key).sort()).toEqual([...slip.keys].sort());
    }
  });

  it("the day back leaves due words out, so its line says more than the days", async () => {
    const view = (await demo("back").today())!;
    expect(view.plan.spread).toBeGreaterThan(0);
  });

  it("on the first day there is no text yet, and the story to start is at A1", async () => {
    const s = demo("first");
    expect(await s.listTexts()).toEqual([]);
    expect(storyToStart(await s.storyShelf())?.level).toBe("A1");
  });

  it.each(["normal", "first"] as const)(
    "Today says of a news item what its page says (%s day)",
    async (day) => {
      const s = demo(day);
      for (const item of await s.todayShelf()) {
        const { plans } = (await s.getReading(await s.openNews(item.date, item.slug)))!;
        expect(item.known).toBeCloseTo(textDifficulty(plans).coverage, 2);
      }
    },
  );
});
