import { type Exercise, type Skill, UNGRADED } from "@app/core";
import type { AppEvent, SqlDriver, VuurtorenRepository, createRepository } from "@app/db";
import type { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  itemsOf,
  saved,
  scheduleDue,
  starterList,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

/** An item of `key` from 3 days back, due at `due`. */
const item = (key: string, due: number, skill: Skill = "recall") =>
  answered(key, DAY0 - 3 * DAY, { due, skill });
const OVERDUE = DAY0 - DAY;
const TOMORROW = DAY0 + DAY + 60_000;
const learning = (key: string) => ({
  type: "WordStateSet" as const,
  lang: "nl",
  key,
  state: "learning" as const,
});

/**
 * "kaas", "melk" and "brood" have a started card ("brood" was never practiced), "boom" a card that
 * has not started, "vis" and "peer" none. All of "kaas", "boom" and "vis" are due, "melk" and "peer"
 * come back tomorrow.
 */
const WORDS = ["kaas", "melk", "brood", "boom", "vis", "peer"];
const history = () => [
  ...usedApp(),
  cards(
    ["kaas", "melk", "brood"].map((key, i) => ({
      key,
      id: 10 + i,
      due: DAY0 + 5 * DAY,
      lastReview: DAY0 - DAY,
    })),
  ),
  saved(["boom"]),
  ...WORDS.map(learning),
  item("kaas", OVERDUE),
  item("melk", TOMORROW),
  item("boom", OVERDUE),
  item("vis", OVERDUE),
  item("peer", TOMORROW),
];
const withCards = (o: Kit = {}) => todaySetup({ starter: [], events: history(), ...o });
const connected = () => withCards({ profile: { mode: "connected" } });

const asked = (xs: readonly Exercise[]) =>
  [...new Set(xs.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key))].sort();
const SOME: Skill[] = ["recognition", "recall"];

describe("a word with a started card is counted through its card only (S9)", () => {
  it("is in no count of Practice, and a word whose card has not started is in them", async () => {
    const kit = await withCards();
    expect(await kit.services.practiceOverview()).toMatchObject({
      due: 2,
      dueBySkill: { recall: 2 },
      tomorrow: 1,
      // "brood" has a card and was never practiced: it is no new word here.
      newAvailable: 0,
    });
    expect((await kit.services.lessonSources!(null)).tomorrow).toEqual(["peer"]);
  });

  it.each([undefined, SOME])("is not in the due exercises (skills: %s)", async (skills) => {
    const kit = await withCards();
    const lesson = await kit.services.startPractice({
      dueOnly: true,
      size: 20,
      ...(skills ? { skills } : {}),
    });
    expect(asked(lesson)).toEqual(["boom", "vis"]);
  });

  it("is not in the due exercises of a day with a plan either", async () => {
    const kit = await withCards();
    await kit.services.today();
    const lesson = await kit.services.startPractice({ dueOnly: true, size: 20 });
    expect(asked(lesson)).toEqual(["boom", "vis"]);
  });

  it.each([undefined, SOME])(
    "is not in a lesson where no words are named (skills: %s)",
    async (skills) => {
      const kit = await withCards();
      const lesson = await kit.services.startPractice({
        size: 20,
        ...(skills ? { skills } : {}),
      });
      expect(asked(lesson)).toEqual(expect.arrayContaining(["boom", "vis"]));
      for (const key of ["kaas", "melk", "brood"]) expect(asked(lesson)).not.toContain(key);
    },
  );

  it.each([undefined, SOME])("is asked when named (skills: %s)", async (skills) => {
    const kit = await withCards();
    const lesson = await kit.services.startPractice({
      keys: ["kaas", "melk", "brood"],
      size: 20,
      ...(skills ? { skills } : {}),
    });
    expect(asked(lesson)).toEqual(["brood", "kaas", "melk"]);
  });

  it.each([undefined, SOME])(
    "is asked when named, whatever skill its old item has (skills: %s)",
    async (skills) => {
      const kit = await withCards();
      await kit.repo.append(item("brood", OVERDUE, "recognition"));
      // Alone, so no other word can give a wrong choice for its old skill.
      const lesson = await kit.services.startPractice({
        keys: ["brood"],
        ...(skills ? { skills } : {}),
      });
      expect(asked(lesson)).toEqual(["brood"]);
    },
  );

  it("stays in the list of mistakes", async () => {
    const kit = await withCards();
    await kit.repo.append(answered("kaas", AT_9 - 60_000, { correct: false }));
    expect((await kit.services.lessonSources!(null)).mistakes).toEqual(["kaas"]);
  });

  it("still counts as learned in practice", async () => {
    const kit = await withCards();
    // The five items are all in review: the number Progress shows does not move with the card.
    expect(await kit.services.practiceOverview()).toMatchObject({
      // The answer of `usedApp` is one more.
      learned: 6,
      bySkill: { recall: 6 },
    });
  });

  it("is practiced as before in Anki mode", async () => {
    const kit = await connected();
    expect(await kit.services.practiceOverview()).toMatchObject({
      due: 3,
      tomorrow: 2,
      newAvailable: 1,
      learned: 6,
    });
    expect((await kit.services.lessonSources!(null)).tomorrow).toEqual(["melk", "peer"]);
    expect(asked(await kit.services.startPractice({ dueOnly: true, size: 20 }))).toEqual([
      "boom",
      "kaas",
      "vis",
    ]);
    expect(asked(await kit.services.startPractice({ size: 20 }))).toContain("brood");
  });
});

describe("a saved word first answered by choice in the plan (S9)", () => {
  const reviews = async (kit: TodayKit) =>
    (await kit.repo.events()).flatMap(({ event: e }) => (e.type === "CardReviewed" ? [e] : []));

  it.each([
    [true, 3],
    [false, 2],
  ])("has its card started once (right: %s)", async (correct, rating) => {
    const kit = await todaySetup({
      starter: starterList(1, 20),
      events: [
        ...usedApp(),
        saved(["huis"], 30_000),
        item("huis", OVERDUE),
        item("huis", OVERDUE, "gender"),
      ],
    });
    const ofHuis = (e: Exercise) => e.key === "huis" && !UNGRADED.has(e.kind);
    const byChoice = (await kit.services.startPractice({ keys: ["huis"], skills: ["gender"] }))
      .filter(ofHuis)
      .slice(0, 1);
    const listed = (await kit.services.startToday())!.exercises.filter(ofHuis);
    // The list asks such a word once (onceWithCard). The other skill comes from a lesson by choice.
    expect(listed).toHaveLength(1);
    const mine = [...listed, ...byChoice];
    expect(new Set(mine.map((e) => e.skill)).size).toBe(2);
    for (const ex of mine) await answer(kit, ex, correct);
    expect((await reviews(kit)).filter((r) => r.cardId === 30_000)).toMatchObject([
      { rating, via: "practice" },
    ]);
    // From the next day on it is its card.
    kit.clock.set(AT_9 + DAY);
    const refs = (await kit.services.today())!.plan.steps.flatMap((s) => s.items);
    expect(refs.filter((r) => r.startsWith("x:huis\u0000"))).toEqual([]);
  });
});

/** Every number of the Practice screen against what a tap on it starts. */
async function agree(kit: TodayKit) {
  const o = await kit.services.practiceOverview({ size: 20 });
  expect(Object.values(o.dueBySkill!).reduce((n, x) => n + x, 0)).toBe(o.due);
  for (const size of [5, 10, 15]) {
    const due = await kit.services.startPractice({ dueOnly: true, size });
    expect(due.filter((e) => !UNGRADED.has(e.kind))).toHaveLength(Math.min(o.due, size));
    expect((await kit.services.practiceOverview({ size })).due).toBe(Math.min(o.due, size));
  }
  // "N words you haven't practiced yet".
  const fresh = await kit.services.startPractice({ size: 15 });
  expect(asked(fresh).length).toBeGreaterThanOrEqual(Math.min(o.newAvailable, 15));
  return o;
}

describe("the numbers on Practice with 60 starter words (review of Task 12)", () => {
  it("agree with their lessons on day 2, before and after the plan", async () => {
    const kit = await todaySetup({ starter: starterList(1, 60), events: usedApp() });
    const doThePlan = async () => {
      for (let i = 0; i < 20; i++) {
        const exercises = (await kit.services.startToday())?.exercises ?? [];
        const open = exercises.filter((e) => !UNGRADED.has(e.kind));
        if (open.length === 0) return;
        for (const e of open) await answer(kit, e);
      }
      throw new Error("The plan does not end");
    };
    await doThePlan();
    const day1 = await kit.repo.nativeCardFacts("nl");
    expect(day1.length).toBeGreaterThan(0);
    kit.clock.set(AT_9 + DAY);
    await kit.services.today();
    const before = await agree(kit);
    await doThePlan();
    const after = await agree(kit);
    // Every word the plan taught has its card: Practice has none of them.
    for (const o of [before, after]) expect(o).toMatchObject({ due: 0, tomorrow: 0 });
    const started = new Set((await kit.repo.nativeCardFacts("nl")).map((c) => c.key!));
    const lesson = await kit.services.startPractice({ size: 15 });
    expect(asked(lesson).filter((k) => started.has(k))).toEqual([]);
  });

  it("agree when some words have no card", async () => {
    const loose = Array.from({ length: 12 }, (_, i) => `los${i}`);
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        cards(
          Array.from({ length: 30 }, (_, i) => ({
            key: `kaart${i}`,
            id: 100 + i,
            due: DAY0 + 5 * DAY,
            lastReview: DAY0 - DAY,
          })),
        ),
        ...[...loose, "nieuw"].map(learning),
        ...Array.from({ length: 30 }, (_, i) => item(`kaart${i}`, OVERDUE)),
        ...loose.map((key) => item(key, OVERDUE)),
      ],
    });
    expect(await agree(kit)).toMatchObject({ due: 12, newAvailable: 1 });
  });

  it("agree when one word without a card is left among words with cards", async () => {
    const kit = await todaySetup({
      starter: [],
      events: [
        ...usedApp(),
        cards(
          Array.from({ length: 8 }, (_, i) => ({
            key: `kaart${i}`,
            id: 100 + i,
            due: DAY0 + 5 * DAY,
            lastReview: DAY0 - DAY,
          })),
        ),
        learning("los"),
        item("los", OVERDUE, "recognition"),
      ],
    });
    // Its card neighbours still give the wrong choices.
    expect(await agree(kit)).toMatchObject({ due: 1 });
    const [ex] = await kit.services.startPractice({ dueOnly: true, skills: ["recognition"] });
    expect(ex?.choices?.length).toBeGreaterThan(1);
  });
});

/** The 0.4.9 code (scripts/vendor-db-0.4.9.sh). A variable, so that typecheck does not follow. */
const OLD: string = `${import.meta.dirname}/../../../../packages/db/test/v0.4.9`;

/** The database of a 0.4.9 device that wrote `events`. */
async function database049(events: readonly AppEvent[]): Promise<SqlDriver> {
  const repository = (await import(`${OLD}/repository.js`)) as {
    createRepository: (
      ...args: Parameters<typeof createRepository>
    ) => Promise<Pick<VuurtorenRepository, "appendAll">>;
  };
  const node = (await import(`${OLD}/node.js`)) as { createNodeDriver: typeof createNodeDriver };
  const driver = await node.createNodeDriver(":memory:");
  let t = DAY0 - 5 * DAY;
  const old = await repository.createRepository(driver, { deviceId: "d", now: () => t++ });
  await old.appendAll(events);
  return driver;
}

describe("the update from 0.4.9 of a word with practice items and a card", () => {
  it("counts the word and asks it once, through its card", async () => {
    const database = await database049([
      ...usedApp(),
      cards([{ key: "kaas", id: 10, due: DAY0 - 5 * DAY }]),
      learning("kaas"),
      learning("vis"),
      item("kaas", OVERDUE),
      item("kaas", TOMORROW, "recognition"),
      item("vis", OVERDUE),
      // A lesson of 0.4.9 answered the card, which is due today.
      {
        type: "CardReviewed",
        lang: "nl",
        cardId: 10,
        rating: 3,
        at: DAY0 - 3 * DAY,
        durationMs: 1000,
        previous: scheduleDue(DAY0 - 5 * DAY),
        schedule: scheduleDue(OVERDUE, DAY0 - 3 * DAY),
        via: "practice",
      },
    ]);
    const kit = await todaySetup({ starter: [], driver: () => database });

    expect((await kit.repo.nativeCard("nl", 10))!.card.schedule!.due).toBe(OVERDUE);
    expect((await kit.repo.practiceAnswers("nl", "kaas")).map((a) => a.at)).toHaveLength(2);
    // Practice counts "vis" alone.
    expect(await agree(kit)).toMatchObject({ due: 1, tomorrow: 0, newAvailable: 0 });
    expect(asked(await kit.services.startPractice({ dueOnly: true, size: 20 }))).toEqual(["vis"]);
    // The day's list has the word once, as its card.
    const refs = itemsOf((await kit.services.today())!.plan);
    expect(refs.filter((r) => r === "c:10" || r.includes("kaas"))).toEqual(["c:10"]);
  });
});
