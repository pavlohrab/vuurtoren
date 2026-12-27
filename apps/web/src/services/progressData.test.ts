import { type DayMark, type Rung, type WordRungRow, rungCounts, studyDayStart } from "@app/core";
import type { ActivityEntry, AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { groupStudyDays } from "./activity.js";
import {
  addedAndKnown,
  createProgressData,
  monthCalendar,
  weeksFromMonday,
  wordsToBuild,
} from "./progressData.js";
import { createLiveServices } from "./live.js";
import { createMockServices } from "./mock.js";
import { D1, MON1, MON2, SUN1, TUE2, WED2, startDayOn } from "./todayEvents.js";
import {
  DAY,
  HOUR,
  type Kit,
  answered,
  cards,
  closeAll,
  joinWords,
  reviewed,
  starterList,
  todaySetup,
} from "./todayTestKit.js";

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await closeAll();
});

/** A local time in December 2026. The 7th and the 14th are Mondays. */
const dec = (date: number, hour = 12) => new Date(2026, 11, date, hour).getTime();
const review = (at: number): ActivityEntry => ({ kind: "review", at });

describe("weeksFromMonday", () => {
  const weeksOf = (entries: ActivityEntry[], now: number, weeks?: number) =>
    weeksFromMonday(groupStudyDays(entries, now, (weeks ?? 12) * 7), now, weeks);

  it("the last week holds only its days so far", () => {
    const now = dec(15);
    const weeks = weeksOf([review(dec(7)), review(dec(13)), review(dec(14)), review(now)], now);
    expect(weeks).toHaveLength(12);
    expect(weeks[0]!.start).toBe("2026-09-28");
    expect(weeks.slice(-2).map((w) => [w.start, w.reviews])).toEqual([
      ["2026-12-07", 2],
      ["2026-12-14", 2],
    ]);
    // Days after today are no days so far.
    const day = { pages: 1, exercises: 0, added: 0, reviews: 0 };
    const ahead = [
      { date: "2026-12-15", ...day },
      { date: "2026-12-16", ...day },
    ];
    expect(weeksFromMonday(ahead, now, 1)).toMatchObject([{ start: "2026-12-14", pages: 1 }]);
  });

  it("a Sunday at 23:00 and a Monday at 3:00 are one week", () => {
    const entries = [review(dec(13, 23)), review(dec(14, 3))];
    expect(weeksOf(entries, dec(14, 5), 2).map((w) => w.reviews)).toEqual([2, 0]);
    // At 3:00 on Monday the week is still the one before.
    expect(weeksOf(entries, dec(14, 3), 1)).toMatchObject([{ start: "2026-12-07", reviews: 2 }]);
  });

  it("has every day of its weeks on a Sunday", () => {
    const now = dec(13, 23);
    const first = new Date(2026, 8, 21, 4).getTime();
    const weeks = weeksOf([review(first), review(now)], now);
    expect([weeks[0], weeks.at(-1)]).toMatchObject([
      { start: "2026-09-21", reviews: 1 },
      { start: "2026-12-07", reviews: 1 },
    ]);
  });

  it("a week is 7 dates over a clock change and a new year", () => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    const autumn = new Date(2026, 9, 27, 12).getTime();
    const sunday = new Date(2026, 9, 25, 23).getTime();
    expect(weeksOf([review(sunday)], autumn, 2)).toMatchObject([
      { start: "2026-10-19", reviews: 1 },
      { start: "2026-10-26", reviews: 0 },
    ]);
    const spring = new Date(2026, 2, 31, 12).getTime();
    expect(weeksOf([], spring, 2).map((w) => w.start)).toEqual(["2026-03-23", "2026-03-30"]);
    const newYear = new Date(2027, 0, 2, 12).getTime();
    expect(weeksOf([review(dec(31)), review(newYear)], newYear, 1)).toMatchObject([
      { start: "2026-12-28", reviews: 2 },
    ]);
  });
});

describe("addedAndKnown", () => {
  it("the chart starts at 0 and ends at the cards known today", () => {
    const now = dec(15);
    const points = addedAndKnown([dec(1), dec(7), dec(13), dec(14), now], now, 3);
    expect(points).toEqual([
      { date: "2026-11-30", known: 0 },
      { date: "2026-12-06", known: 1 },
      { date: "2026-12-13", known: 3 },
      { date: "2026-12-15", known: 5 },
    ]);
    expect(addedAndKnown([], now)).toHaveLength(13);
  });

  it("a card without a date, from before the weeks or from later is in none", () => {
    const now = dec(15);
    const points = addedAndKnown([null, 0, dec(6), now + DAY], now, 2);
    expect(points.map((p) => p.known)).toEqual([0, 0, 0]);
  });

  it("a card of Monday at 3:00 is in the week before", () => {
    const points = addedAndKnown([dec(14, 3), dec(14, 4)], dec(15), 2);
    expect(points.map((p) => p.known)).toEqual([0, 1, 2]);
  });

  it("a first card from yesterday", () => {
    const points = addedAndKnown([dec(14)], dec(15));
    expect(points.map((p) => p.known)).toEqual([...Array<number>(12).fill(0), 1]);
  });
});

describe("monthCalendar", () => {
  const marksOn = (marks: Record<string, DayMark>) =>
    Object.fromEntries(
      Object.entries(marks).map(([date, m]) => [
        studyDayStart(new Date(`${date}T12:00`).getTime()),
        m,
      ]),
    );
  const marks = marksOn({
    "2026-11-30": "free",
    "2026-12-01": "missed",
    "2026-12-02": "counted",
    "2026-12-12": "free",
  });

  it("December 2026 starts with Monday 30 November", () => {
    const days = monthCalendar(marks, dec(15), true);
    expect(days).toHaveLength(32);
    expect(days.slice(0, 3)).toEqual([
      { day: 30, inMonth: false, mark: "free" },
      { day: 1, inMonth: true, mark: null },
      { day: 2, inMonth: true, mark: "counted" },
    ]);
    expect(days[12]!.mark).toBe("free");
    expect(days[15]).toEqual({ day: 15, inMonth: true, mark: "today" });
    expect(days.at(-1)).toEqual({ day: 31, inMonth: true, mark: null });
  });

  it("no free day with Days in a row off", () => {
    const days = monthCalendar(marks, dec(15), false);
    expect(days.filter((d) => d.mark === "free")).toEqual([]);
    expect(days[2]!.mark).toBe("counted");
  });

  it("today is a day that counts once it does", () => {
    const today = marksOn({ "2026-12-15": "counted" });
    expect(monthCalendar(today, dec(15), true)[15]!.mark).toBe("counted");
  });

  it("the month is that of the study day, and may start on its Monday", () => {
    // 1 January at 3:00 is still 31 December.
    const night = monthCalendar({}, new Date(2027, 0, 1, 3).getTime(), true);
    expect(night.at(-1)).toEqual({ day: 31, inMonth: true, mark: "today" });
    const january = monthCalendar(
      marksOn({ "2026-12-31": "counted" }),
      new Date(2027, 0, 1, 9).getTime(),
      true,
    );
    expect(january.slice(3, 5)).toEqual([
      { day: 31, inMonth: false, mark: "counted" },
      { day: 1, inMonth: true, mark: "today" },
    ]);
    const february = monthCalendar({}, new Date(2027, 1, 10, 9).getTime(), true);
    expect([february.length, february[0]!.day]).toEqual([28, 1]);
  });

  it("keeps its days over a clock change", () => {
    vi.stubEnv("TZ", "Europe/Amsterdam");
    const now = new Date(2026, 9, 31, 12).getTime();
    const days = monthCalendar(
      marksOn({ "2026-10-25": "counted", "2026-10-26": "free" }),
      now,
      true,
    );
    expect(days.filter((d) => d.mark).map((d) => [d.day, d.mark])).toEqual([
      [25, "counted"],
      [26, "free"],
      [31, "today"],
    ]);
  });
});

describe("wordsToBuild", () => {
  const row = (key: string, credit: Rung, rank: number | null, pKnown = 0): WordRungRow => ({
    key,
    rank,
    credit,
    use: false,
    pKnown,
  });

  it("gives the words of the level at Understand, the most common first", () => {
    const rows = [
      row("later", 1, 900),
      row("eerst", 1, 5),
      row("nieuw", 0, 6),
      row("gebouwd", 2, 7),
      row("hoger", 1, 1500),
      row("eigen", 1, null),
      row("midden", 1, 400),
    ];
    expect(wordsToBuild(rows, "A1", 10)).toEqual(["eerst", "midden", "later"]);
    expect(wordsToBuild(rows, "A1", 2)).toEqual(["eerst", "midden"]);
    expect(wordsToBuild(rows, "A2", 10)).toEqual(["hoger"]);
  });

  it("gives the best known first, and of two known alike the more common one", () => {
    const rows = [
      row("vaag", 1, 5, 0.3),
      row("zeker", 1, 900, 0.9),
      row("laat", 1, 400, 0.6),
      row("vroeg", 1, 20, 0.6),
    ];
    expect(wordsToBuild(rows, "A1", 10)).toEqual(["zeker", "vroeg", "laat", "vaag"]);
    expect(wordsToBuild(rows, "A1", 1)).toEqual(["zeker"]);
  });

  it("ranks a meaning by how well that meaning is known", () => {
    const rows = [row("bank", 0, 3, 0.9), row("bank~bench", 1, 3, 0.2), row("slot", 1, 400, 0.5)];
    expect(wordsToBuild(rows, "A1", 10)).toEqual(["slot", "bank~bench"]);
  });

  it("names a word by itself, also when a meaning of it comes first", () => {
    const rows = [row("slot~lock", 1, 400), row("slot", 1, 400)];
    expect(wordsToBuild(rows, "A1", 10)).toEqual(["slot"]);
  });

  it("names a word once, by the meaning that is understood", () => {
    const rows = [
      row("bank", 0, 300),
      row("bank~bench", 1, 300),
      row("bank~money", 1, 300),
      row("slot", 1, 400),
      row("slot~lock", 1, 400),
      // One meaning is built already, and so is the word.
      row("huis~home", 1, 3),
      row("huis", 2, 3),
    ];
    expect(wordsToBuild(rows, "A1", 10)).toEqual(["bank~bench", "slot"]);
  });
});

describe("wordSkills", () => {
  const right = (key: string, at: number, kind: string) => answered(key, at + HOUR, { kind });
  const understood = (key: string, ...days: number[]) =>
    days.map((d) => right(key, d, "meaning-choice"));
  const built = (key: string, ...days: number[]) => days.map((d) => right(key, d, "scramble"));
  const written = (key: string, ...days: number[]) => days.map((d) => right(key, d, "cloze-typed"));

  async function setup(events: AppEvent[], o: Kit & { ai?: boolean } = {}) {
    const kit = await todaySetup({
      now: TUE2 + 5 * HOUR,
      starter: starterList(1, 20),
      ...o,
      events: [...startDayOn(D1), ...events],
    });
    const data = createProgressData({
      repo: kit.repo,
      lang: async () => "nl",
      profile: async () => kit.profile(),
      services: () => kit.services,
      aiReady: () => o.ai ?? false,
      now: kit.clock.now,
    });
    return { kit, wordSkills: data.wordSkills };
  }

  it("a word that reached Build this week counts once, also with two meanings", async () => {
    const { wordSkills } = await setup([
      ...understood("bank~bench", MON1, MON1 + DAY),
      ...built("bank~bench", SUN1, MON2),
      ...built("bank~money", SUN1, TUE2),
    ]);
    expect(await wordSkills()).toEqual({
      understand: 1,
      build: 1,
      write: 0,
      use: null,
      // The 20 starter words and the two meanings, as Words lists them.
      total: 22,
      week: { understand: 0, build: 1, write: 0 },
    });
  });

  it("the total is every word Words lists under All, with a rung or without", async () => {
    const { kit, wordSkills } = await setup([
      ...understood("w1", SUN1),
      { type: "WordStateSet", lang: "nl", key: "stoel", state: "seen" },
    ]);
    // Words shows for All what `words()` lists: the word rows.
    const all = await kit.repo.words("nl");
    expect((await wordSkills())!.total).toBe(all.length);
    expect(all.length).toBe(21);
  });

  it("a word that had the rung before by another meaning is not new", async () => {
    const { wordSkills } = await setup([
      ...built("bank~bench", MON1, MON1 + DAY),
      ...built("bank~money", SUN1, MON2),
    ]);
    expect((await wordSkills())!.week).toEqual({ understand: 0, build: 0, write: 0 });
  });

  it("the week starts on Monday at 4:00", async () => {
    const at = (key: string, ms: number) => answered(key, ms, { kind: "meaning-choice" });
    const { wordSkills } = await setup([
      at("w1", MON1),
      at("w1", MON2 - 1),
      at("w2", MON1),
      at("w2", MON2),
    ]);
    expect(await wordSkills()).toMatchObject({ understand: 2, week: { understand: 1 } });
  });

  it("a word written right counts for the rungs under it, in the counts and in the week", async () => {
    const { wordSkills } = await setup(written("w1", SUN1, MON2));
    expect(await wordSkills()).toMatchObject({
      understand: 1,
      build: 1,
      write: 1,
      week: { understand: 1, build: 1, write: 1 },
    });
  });

  it("a word with a known card was understood before", async () => {
    const { wordSkills } = await setup([
      cards([{ key: "w1", id: 7000, due: TUE2 + 40 * DAY, lastReview: MON1, stability: 60 }]),
      ...built("w1", SUN1, MON2),
    ]);
    expect(await wordSkills()).toMatchObject({
      understand: 1,
      week: { understand: 0, build: 1 },
    });
  });

  it("a word marked known this week and understood this week is new", async () => {
    const { kit, wordSkills } = await setup(understood("w1", SUN1, MON2));
    const mark: AppEvent = { type: "WordStateSet", lang: "nl", key: "w1", state: "known" };
    await kit.repo.append(mark);
    expect(await wordSkills()).toMatchObject({ understand: 1, week: { understand: 1 } });
    const before = await setup([mark, ...understood("w1", SUN1, MON2)]);
    expect(await before.wordSkills()).toMatchObject({ understand: 1, week: { understand: 0 } });
  });

  it("a word at its rung since before the start day is not new", async () => {
    const { wordSkills } = await setup([
      right("w1", D1 - DAY, "scramble"),
      ...built("w1", SUN1, MON2),
    ]);
    expect(await wordSkills()).toMatchObject({ build: 1, week: { understand: 0, build: 0 } });
  });

  it("an answer from a clock that ran ahead is no gain", async () => {
    const { kit, wordSkills } = await setup(understood("w1", SUN1, TUE2 + 400 * DAY));
    expect((await wordSkills())!.week).toEqual({ understand: 0, build: 0, write: 0 });
    kit.clock.set(TUE2 + 30 * DAY);
    expect((await wordSkills())!.week).toEqual({ understand: 0, build: 0, write: 0 });
  });

  it("a rung reached this week before a later start day is new", async () => {
    const kit = await todaySetup({
      now: WED2 + 5 * HOUR,
      starter: starterList(1, 20),
      events: [...startDayOn(WED2), ...built("w1", MON2, TUE2)],
    });
    const data = createProgressData({
      repo: kit.repo,
      lang: async () => "nl",
      profile: async () => kit.profile(),
      services: () => kit.services,
      aiReady: () => false,
      now: kit.clock.now,
    });
    expect((await data.wordSkills())!.week).toMatchObject({ build: 1 });
  });

  it("a word ignored since is in no count and no week", async () => {
    const { wordSkills } = await setup([
      ...understood("w1", SUN1, MON2),
      { type: "WordStateSet", lang: "nl", key: "w1", state: "ignored" },
    ]);
    expect(await wordSkills()).toMatchObject({ understand: 0, week: { understand: 0 } });
  });

  /** Remembered on its flashcard, on these days. */
  const remembered = (cardId: number, ...days: number[]) =>
    days.map((d) => reviewed(cardId, d + HOUR));
  const planned = (day: number, cardPace?: number): AppEvent =>
    ({
      type: "TodayPlanned",
      lang: "nl",
      day,
      dayEnd: day + DAY,
      plan: {
        lang: "nl",
        day,
        dayEnd: day + DAY,
        minutes: 20,
        pace: 30,
        ...(cardPace ? { cardPace } : {}),
        grammarShare: 0,
        spread: 0,
        away: 0,
        first: false,
        stop: "A1",
        goalRung: 1,
        steps: [{ kind: "words", items: [] }],
      },
    }) as unknown as AppEvent;

  it("a word remembered on a second day this week is new, with cards only", async () => {
    const { wordSkills } = await setup([
      cards([
        { key: "w1", id: 7000 },
        { key: "w2", id: 7001 },
        { key: "w3", id: 7002 },
      ]),
      ...remembered(7000, SUN1, MON2),
      ...remembered(7001, MON1, SUN1),
      ...remembered(7002, MON2),
    ]);
    expect(await wordSkills()).toMatchObject({
      understand: 2,
      week: { understand: 1, build: 0, write: 0 },
    });
  });

  it("the week does not fall by the update, and later such a word is counted once", async () => {
    // By its card in the week before, and by exercises this week: 0.5.2 counted it now.
    const events = [
      cards([
        { key: "w1", id: 7000 },
        { key: "w2", id: 7001 },
      ]),
      ...remembered(7000, MON1, MON1 + DAY),
      ...remembered(7001, MON1, MON1 + DAY),
      ...understood("w1", SUN1, MON2),
      ...built("w2", SUN1, MON2),
    ];
    const week = async (more: AppEvent[]) =>
      (await (await setup([...events, ...more])).wordSkills())!.week;
    const asBefore = { understand: 2, build: 1, write: 0 };
    expect(await week([])).toEqual(asBefore);
    expect(await week([planned(SUN1), planned(TUE2, 9)])).toEqual(asBefore);
    // The new day was there before this week: these words were counted when their cards got there.
    expect(await week([planned(SUN1, 9)])).toEqual({ understand: 0, build: 1, write: 0 });
  });

  it("a merged word is one word, in the counts and in the week", async () => {
    const { kit, wordSkills } = await setup([
      cards([
        { key: "fiets", id: 7000 },
        { key: "fietsen", id: 7001 },
      ]),
      ...understood("fiets", SUN1),
      ...understood("fietsen", MON2),
    ]);
    await joinWords(kit.repo, "fiets", "fietsen");
    // The 20 starter words and the one that stayed.
    expect(await wordSkills()).toMatchObject({
      understand: 1,
      total: 21,
      week: { understand: 1 },
    });
  });

  it("the counts are those of rungCounts, and Use needs an AI", async () => {
    const events = [...written("w1", MON1, SUN1), right("w2", MON2, "use")];
    const { kit, wordSkills } = await setup(events, { ai: true });
    const s = (await wordSkills())!;
    expect([s.understand, s.build, s.write, s.use]).toEqual(
      rungCounts(await kit.services.wordRungs()),
    );
    expect(s.use).toBe(1);
    expect((await (await setup(events)).wordSkills())!.use).toBeNull();
  });

  it("the step on the word card is counted here", async () => {
    const { kit, wordSkills } = await setup(built("w1", SUN1, MON2));
    expect(await kit.services.creditRung("w1")).toBe(2);
    expect(await wordSkills()).toMatchObject({ understand: 1, build: 1, write: 0, total: 20 });
  });

  it("zeros before the first answer", async () => {
    expect(await (await setup([])).wordSkills()).toEqual({
      understand: 0,
      build: 0,
      write: 0,
      use: null,
      total: 20,
      week: { understand: 0, build: 0, write: 0 },
    });
  });

  it("null with words in Anki", async () => {
    const { wordSkills } = await setup(understood("w1", SUN1, MON2), {
      profile: { mode: "connected" },
      ai: true,
    });
    expect(await wordSkills()).toBeNull();
  });
});

describe("the services of Progress", () => {
  it("the app gives the weeks, the cards added and the words by skill", async () => {
    const now = dec(15);
    vi.useFakeTimers({ toFake: ["Date"], now });
    const { repo, clock } = await todaySetup({
      now,
      starter: [],
      events: [
        ...startDayOn(D1),
        // A known card of 8 December, and one of long ago.
        cards([
          { key: "brug", id: 1, noteId: dec(8), due: now + 40 * DAY, stability: 60 },
          { key: "huis", id: 2, noteId: dec(1) - 200 * DAY, due: now + 40 * DAY, stability: 60 },
        ]),
      ],
    });
    // An answer is in the week in which it was written down.
    for (const at of [dec(13, 23), dec(14, 3), dec(14, 5)]) {
      clock.set(at);
      await repo.append(answered("w1", at, { kind: "meaning-choice" }));
    }
    const app = createLiveServices(repo);
    const weeks = await app.activityWeeks();
    expect(weeks).toHaveLength(12);
    expect(weeks.slice(-2).map((w) => w.exercises)).toEqual([2, 1]);
    expect((await app.addedOverTime(2)).map((p) => p.known)).toEqual([0, 1, 1]);
    expect(await app.wordSkills()).toEqual({
      understand: 3,
      build: 0,
      write: 0,
      use: null,
      total: 3,
      week: { understand: 1, build: 0, write: 0 },
    });
  });

  it("on a Monday at 3:00 the first of the twelve Mondays is still there", async () => {
    const now = dec(14, 3);
    vi.useFakeTimers({ toFake: ["Date"], now });
    const { repo, clock } = await todaySetup({ now, starter: [], events: [...startDayOn(D1)] });
    const first = new Date(2026, 8, 21, 12).getTime();
    clock.set(first);
    await repo.append(answered("w1", first, { kind: "meaning-choice" }));
    clock.set(now);
    const weeks = await createLiveServices(repo).activityWeeks();
    expect(weeks[0]).toMatchObject({ start: "2026-09-21", exercises: 1 });
  });

  it("the demo counts the same words, and none with words in Anki", async () => {
    const demo = createMockServices({ latencyMs: 0, native: true });
    const s = (await demo.wordSkills())!;
    // The mock's numbers, which stand under the plate's.
    expect([s.understand, s.build, s.write, s.use, s.total]).toEqual([2104, 904, 236, 0, 2435]);
    expect(s.week).toEqual({ understand: 14, build: 9, write: 3 });
    expect(await demo.activityWeeks()).toHaveLength(12);
    expect((await demo.addedOverTime())[0]!.known).toBe(0);
    expect(await createMockServices({ latencyMs: 0 }).wordSkills()).toBeNull();
  });
});
