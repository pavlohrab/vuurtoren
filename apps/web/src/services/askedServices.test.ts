/** The answers that a page could not save before it went, at the next start of the app. */
import {
  DEFAULT_DECK_OPTIONS,
  type Exercise,
  type NativeNotetype,
  defaultProfile,
  studyDayStart,
} from "@app/core";
import { DatabaseTerminatedError, type KeptStore, type SqlDriver, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;
const HOUR = 3_600_000;
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ["Date"] }));
afterEach(() => void vi.useRealTimers());

const WORD: NativeNotetype = {
  id: "vuurtoren-word",
  name: "Vuurtoren Word",
  kind: "standard",
  fields: ["Word", "Gloss"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss" },
};

function device() {
  const items = new Map<string, string>();
  const acts = new Map<string, string>();
  const kept: KeptStore = {
    keep: (id, act) => void acts.set(id, act),
    drop: (id) => void acts.delete(id),
    all: () => [...acts],
  };
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  return { items, acts, kept, storage };
}

const platformOf = (d: ReturnType<typeof device>) => ({
  fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch,
  storage: d.storage,
});

/**
 * One start of the app; `leave` stops every answer of the database, and `leaveAfter` does so after
 * that many messages. `error`: a call then fails as the browser's driver does.
 */
async function start(
  data: SqlDriver,
  d: ReturnType<typeof device>,
  { after = Infinity, error = false, wait = true } = {},
) {
  let left = after;
  let gone = false;
  const replays: number[] = [];
  const step = <T>(fn: () => Promise<T>): Promise<T> => {
    if (left-- <= 0) gone = true;
    if (!gone) return fn();
    return error ? Promise.reject(new DatabaseTerminatedError()) : new Promise(() => undefined);
  };
  const exec: SqlDriver["exec"] = (sql, params) => step(() => data.exec(sql, params));
  const opening = createRepository(
    {
      ...data,
      exec,
      async transaction(fn: () => Promise<unknown>) {
        await exec("BEGIN IMMEDIATE");
        try {
          const done = await fn();
          await exec("COMMIT");
          return done;
        } catch (e) {
          if (!gone) await data.exec("ROLLBACK");
          throw e;
        }
      },
      execMany: undefined,
      replay: undefined,
    } as unknown as SqlDriver,
    { deviceId: "d", kept: d.kept, probe: { replayed: () => replays.push(1) } },
  );
  const repo = await opening;
  const services = createLiveServices(repo, {
    platform: platformOf(d),
  });
  await services.askAgain?.();
  // What takes longer than the start waits goes on behind it.
  if (wait) await Promise.race([services.caughtUp?.(), new Promise((r) => setTimeout(r, 5_000))]);
  return {
    repo,
    services,
    replays,
    leave: () => (gone = true),
    leaveAfter: (n: number) => (left = n),
    isGone: () => gone,
  };
}

async function withCard() {
  const data = await createNodeDriver();
  const d = device();
  const first = await start(data, d);
  await first.repo.append({
    type: "LanguageProfileSet",
    profile: defaultProfile("nl", [], "native"),
  });
  await first.repo.append({
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "vuurtoren",
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: [{ id: 1, notetypeId: WORD.id, fields: ["huis", "house"], tags: [], key: "huis" }],
    cards: [{ id: 11, noteId: 1, ord: 0, deck: "Dutch", position: 0 }],
  });
  return { data, d, first };
}
const reviews = async (repo: { events(): Promise<{ event: { type: string } }[]> }) =>
  (await repo.events()).map((e) => e.event).filter((e) => e.type === "CardReviewed");

it("a Review answer counts from its moment, with the schedule it would have had", async () => {
  const { data, d, first } = await withCard();
  first.leave();
  void first.services.answerReview(11, 3, 900, NOW);
  expect(d.items.size).toBeGreaterThan(0);
  // Opened again two days later.
  vi.setSystemTime(NOW + 2 * DAY);
  const next = await start(data, d);
  const [answer, ...more] = await reviews(next.repo);
  expect(more).toEqual([]);

  const twin = await withCard();
  vi.setSystemTime(NOW);
  await twin.first.services.answerReview(11, 3, 900, NOW);
  expect(answer).toEqual((await reviews(twin.first.repo))[0]);
  // Not once more.
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
});

it("a lesson's answer gives its card the review that was still to be written, once", async () => {
  const { data, d } = await withCard();
  const ask = (at: number) =>
    d.storage.setItem(
      "vuurtoren.asked",
      JSON.stringify([
        {
          id: "1",
          db: "d",
          name: "lessonCard",
          args: ["nl", { key: "huis", startsCard: true }, 11, true, { ms: 900, at }],
        },
      ]),
    );
  // Of an earlier day: the day asks the card again.
  ask(studyDayStart(NOW) - 1000);
  expect(await reviews((await start(data, d)).repo)).toEqual([]);
  ask(NOW - 1000);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
  ask(NOW - 1000);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(1);
});

it("the language profile is kept from the moment it is saved", async () => {
  const { data, d, first } = await withCard();
  const profile = (await first.services.languageProfile())!;
  first.leave();
  void first.services.saveLanguageProfile({ ...profile, mode: "connected" });
  const next = await start(data, d);
  expect((await next.services.languageProfile())!.mode).toBe("connected");
});

it("presses that wait in a line behind a slow save are there afterwards", async () => {
  const { data, d, first } = await withCard();
  const { reviewId } = await first.services.answerReview(11, 3, 900, NOW);
  // None of them has its turn before the page goes.
  first.services.keepUndo!(11, reviewId);
  first.services.keepKnown!("fiets");
  first.leave();
  const next = await start(data, d);
  const types = (await next.repo.events()).map((e) => e.event.type);
  expect(types.filter((t) => t === "CardReviewUndone")).toHaveLength(1);
  expect((await next.repo.word("nl", "fiets"))?.state).toBe("known");
  next.services.keepReview!(11, 3, 900, NOW + 1);
  next.leave();
  const last = await start(data, d);
  expect(await reviews(last.repo)).toHaveLength(2);
  expect(d.items.get("vuurtoren.asked")).toBeUndefined();
});

it.each([
  ["neither is written", 0],
  ["the answer is on its way to the data", 14],
])("Undo of an answer that is not saved yet takes it out when %s", async (_, messages) => {
  const { data, d, first } = await withCard();
  first.leaveAfter(messages);
  const answer = first.services.keepReview!(11, 3, 900, NOW)();
  const undo = first.services.keepUndo!(11, NOW);
  void answer.then(undo).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 100));
  first.leave();
  await data.exec("ROLLBACK").catch(() => undefined);
  const next = await start(data, d);
  expect((await next.repo.nativeCard("nl", 11))?.card.schedule).toBeUndefined();
  expect(await next.services.lastReview()).toBeNull();
  // Once, also at the start after it, and a later answer stays.
  await next.services.answerReview(11, 3, 900, NOW + 1);
  const last = await start(data, d);
  expect((await last.services.lastReview())?.at).toBe(NOW + 1);
  const types = (await last.repo.events()).map((e) => e.event.type);
  expect(types.filter((t) => t === "CardReviewUndone")).toHaveLength(1);
  expect(d.items.get("vuurtoren.asked")).toBeUndefined();
});

it("Undo of an answer that was never saved writes nothing", async () => {
  const { first } = await withCard();
  await first.services.keepUndo!(11, NOW)();
  expect((await first.repo.events()).map((e) => e.event.type)).not.toContain("CardReviewUndone");
});

it("a profile saved before it was read keeps the start level that is in the data", async () => {
  const { data, d, first } = await withCard();
  const profile = defaultProfile("nl", [], "native");
  await first.repo.append({ type: "LanguageProfileSet", profile: { ...profile, starterFrom: 4 } });
  const page = await start(data, d);
  page.leave();
  void page.services.saveLanguageProfile({ ...profile, tags: ["new"] });
  const next = await start(data, d);
  expect(await next.repo.languageProfile("nl")).toMatchObject({ starterFrom: 4, tags: ["new"] });
  expect(d.items.get("vuurtoren.asked")).toBeUndefined();
});

it("a reader's blank gives its card the review that was still to be written, once", async () => {
  const { data, d, first } = await withCard();
  await first.services.answerReview(11, 3, 900, NOW);
  vi.setSystemTime(NOW + 10 * DAY);
  await (await start(data, d)).services.answerReview(11, 3, 900, NOW + 10 * DAY);
  vi.setSystemTime(NOW + 100 * DAY);
  const page = await start(data, d);
  page.leave();
  void page.services.recordClozeAnswer("huis", true, false);
  const next = await start(data, d);
  expect(await reviews(next.repo)).toHaveLength(3);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(3);
  // Of an earlier day: the day asks the card again.
  next.leave();
  void next.services.recordClozeAnswer("huis", false, false);
  vi.setSystemTime(NOW + 101 * DAY);
  expect(await reviews((await start(data, d)).repo)).toHaveLength(3);
});

it.each([
  ["comes after the start", false],
  ["came in before it", true],
])(
  "I know it asked again has the time of its press: a later choice that %s wins",
  async (_, before) => {
    const { data, d, first } = await withCard();
    const other = await createRepository(await createNodeDriver(), { deviceId: "b" });
    await other.importEvents(await first.repo.exportEvents());
    const fiets = await first.services.inspectWord("fiets");
    const page = await start(data, d);
    const huis = await page.services.inspectWord("huis");
    page.leave();
    void page.services.markKnown(huis);
    void page.services.markKnown(fiets);
    const asked = d.items.get("vuurtoren.asked")!;
    expect(asked).toBeDefined();

    vi.setSystemTime(NOW + HOUR);
    const elsewhere = createLiveServices(other, { platform: platformOf(device()) });
    await elsewhere.relearnWord!(await elsewhere.inspectWord("huis"));
    const theirs = (await other.exportEvents()).filter((e) => e.deviceId === "b");
    expect(theirs.length).toBeGreaterThan(0);
    vi.setSystemTime(NOW + 2 * HOUR);
    if (before) {
      d.items.clear();
      await (await start(data, d)).repo.importEvents(theirs);
      d.items.set("vuurtoren.asked", asked);
    }
    const next = await start(data, d);
    // One replay for both words, and none when nothing in the log is later.
    expect(next.replays).toHaveLength(before ? 1 : 0);
    if (!before) {
      expect((await next.repo.word("nl", "huis"))?.state).toBe("known");
      await next.repo.importEvents(theirs);
    }
    expect((await next.repo.nativeCard("nl", 11))?.card.schedule).toBeUndefined();
    expect((await next.repo.word("nl", "huis"))?.state).not.toBe("known");
    expect((await next.repo.word("nl", "fiets"))?.state).toBe("known");
    const known = (await next.repo.exportEvents()).filter(
      (e) => e.event.type === "NativeCardsChanged" && e.event.reason === "known",
    );
    expect(known.map((e) => e.createdAt)).toEqual([NOW]);
  },
);

const EXERCISE = {
  id: "e1",
  key: "huis",
  skill: "recall",
  kind: "cloze-typed",
  startsCard: true,
  prompt: { sentence: "Het huis is groot." },
  answer: "huis",
} as unknown as Exercise;

describe.each([
  ["the driver says so", true],
  ["nothing answers", false],
])("a lesson answer whose page is left at any message, and %s", (_, error) => {
  const until = async (gone: () => boolean, work: Promise<unknown>) => {
    let done = false;
    void work.then(
      () => (done = true),
      () => (done = true),
    );
    while (!done && !gone()) await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 2));
  };
  /** The answer, left after `n` messages; whether all of it was done. */
  const answered = async (answer: string, n: number) => {
    const { data, d } = await withCard();
    const page = await start(data, d, { error });
    page.leaveAfter(n);
    const given = { exerciseId: "e1", answer, hintsUsed: 0, ms: 900 };
    await until(page.isGone, page.services.answerExercise(EXERCISE, given));
    const whole = !page.isGone();
    page.leave();
    await data.exec("ROLLBACK").catch(() => undefined);
    return { data, d, whole };
  };
  const written = async (data: SqlDriver, d: ReturnType<typeof device>) => {
    const { repo } = await start(data, d);
    const types = (await repo.events()).map((e) => e.event.type);
    const of = (type: string) => types.filter((t) => t === type).length;
    expect(d.items.get("vuurtoren.asked")).toBeUndefined();
    return `${of("ExerciseAnswered")} answer, ${of("CardReviewed")} card`;
  };

  it.each(["huis", "zzz"])(
    "answered with %s, it and its card are there once",
    async (answer) => {
      const lost: string[] = [];
      let n = 0;
      for (let whole = false; !whole; n++) {
        const page = await answered(answer, n);
        whole = page.whole;
        const got = await written(page.data, page.d);
        if (got !== "1 answer, 1 card") lost.push(`${n}: ${got}`);
      }
      expect(n).toBeGreaterThan(20);
      expect(lost).toEqual([]);
    },
    60_000,
  );

  it("nor when the next start is left too", async () => {
    const lost: string[] = [];
    let tried = 0;
    for (const n of [0, 12, 24, 28, 32, 36]) {
      for (let m = 0, whole = false; !whole; m += 3) {
        const { data, d } = await answered("zzz", n);
        let gone = false;
        const next = start(data, d, { after: m, error }).then((page) => {
          whole = !page.isGone();
          gone = true;
        });
        await Promise.race([
          until(() => gone, next),
          new Promise((r) => setTimeout(r, error ? 1000 : 40)),
        ]);
        await data.exec("ROLLBACK").catch(() => undefined);
        const got = await written(data, d);
        if (got !== "1 answer, 1 card") lost.push(`${n}/${m}: ${got}`);
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(60);
    expect(lost).toEqual([]);
  }, 120_000);
});

describe("a start with a big log and an older save", () => {
  async function older() {
    const { data, d, first } = await withCard();
    const page = await start(data, d);
    const huis = await page.services.inspectWord("huis");
    page.leave();
    void page.services.markKnown(huis);
    const asked = d.items.get("vuurtoren.asked")!;
    d.items.clear();
    d.acts.clear();
    vi.setSystemTime(NOW + HOUR);
    await first.repo.appendAll(
      Array.from({ length: 1_001 }, (_, i) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key: `w${i}`,
        state: "known" as const,
      })),
    );
    d.items.set("vuurtoren.asked", asked);
    return { data, d };
  }

  it("shows the first screen first, and Review waits for the replay", async () => {
    const { data, d } = await older();
    const page = await start(data, d, { wait: false });
    expect(page.replays).toHaveLength(0);
    let order = "";
    const queue = page.services.reviewQueue().then((q) => {
      order += `review after ${page.replays.length}`;
      return q;
    });
    const lesson = page.services.startPractice().then(() => (order += ", lesson"));
    const synced = page.services.autoSync!("start").then((changed) => {
      expect(page.replays).toHaveLength(1);
      return changed;
    });
    // Other pages are not held up.
    expect(await page.services.languageProfile()).not.toBeNull();
    expect((await page.services.reviewOverview()).native).toBe(true);
    expect(page.replays).toHaveLength(0);
    expect(order).toBe("");
    // An answer of now waits, kept, and comes after the ones before it.
    const now = page.services.answerReview(11, 3, 900, NOW + HOUR);
    expect(d.items.get("vuurtoren.asked")).toContain('"review"');
    await queue;
    expect(order).toContain("review after 1");
    // The screens read again.
    expect(await synced).toBe(true);
    await Promise.all([now, lesson]);
    expect(page.replays).toHaveLength(1);
    expect(await reviews(page.repo)).toHaveLength(1);
    expect(d.items.get("vuurtoren.asked")).toBeUndefined();
  });

  it("makes the plan of the day after the replay, never from tables that are behind", async () => {
    const { data, d, first } = await withCard();
    const answered = (at: number, due: number, reps: number) => ({
      type: "CardReviewed" as const,
      lang: "nl",
      cardId: 11,
      rating: 3 as const,
      at,
      durationMs: 900,
      schedule: {
        state: 2 as const,
        due,
        stability: 5,
        difficulty: 5,
        reps,
        lapses: 0,
        lastReview: at,
        scheduledDays: 5,
        learningSteps: 0,
      },
    });
    await first.repo.append(answered(NOW, NOW + DAY, 1));
    vi.setSystemTime(NOW + 2 * DAY);
    await first.repo.appendAll(
      Array.from({ length: 1_001 }, (_, i) => ({
        type: "WordStateSet" as const,
        lang: "nl",
        key: `w${i}`,
        state: "known" as const,
      })),
    );
    // The card was answered on another device, and the sync stopped before its replay.
    const other = await createRepository(await createNodeDriver(), {
      deviceId: "b",
      now: () => NOW + DAY,
    });
    await other.append(answered(NOW + DAY, NOW + 9 * DAY, 2));
    await first.repo.importEvents(await other.exportEvents(), { deferReplay: true });
    first.leave();

    const page = await start(data, d, { wait: false });
    expect(page.replays).toHaveLength(0);
    const view = await page.services.today!();
    expect(view!.plan.steps.flatMap((s) => s.items)).not.toContain("c:11");
    expect(page.replays).toHaveLength(1);
  }, 30_000);

  it("goes on at the next start when the page is closed before the replay", async () => {
    const { data, d } = await older();
    const page = await start(data, d, { wait: false });
    await page.services.syncBeforeLeaving?.();
    page.leave();
    const before = await data.exec("SELECT count(*) AS n FROM events");
    const next = await start(data, d);
    expect(next.replays).toHaveLength(1);
    expect(await data.exec("SELECT count(*) AS n FROM events")).toEqual(before);
    const [known] = await data.exec(
      "SELECT count(*) AS n FROM events WHERE json_extract(payload, '$.reason') = 'known'",
    );
    expect(known!["n"]).toBe(1);
  });

  it("does not wait for a server that says nothing", async () => {
    const { data, d, first } = await withCard();
    const press = first.repo.press();
    first.leave();
    d.items.set(
      "vuurtoren.asked",
      JSON.stringify([{ id: "1", db: "d", name: "known", args: ["huis"], press }]),
    );
    let answer!: () => void;
    const silence = new Promise<void>((done) => (answer = done));
    const repo = await createRepository(data, { deviceId: "d", kept: d.kept });
    const services = createLiveServices(repo, {
      platform: {
        storage: d.storage,
        fetch: (async () => {
          await silence;
          return new Response("", { status: 404 });
        }) as unknown as typeof fetch,
      },
    });
    await services.askAgain!();
    // Review is there, and the word is still kept.
    await services.reviewQueue();
    expect(d.items.get("vuurtoren.asked")).toContain('"known"');
    answer();
    await vi.waitFor(() => expect(d.items.get("vuurtoren.asked")).toBeUndefined());
    await vi.waitFor(async () => expect((await repo.word("nl", "huis"))?.state).toBe("known"));
  }, 15_000);

  it("does not wait longer than a moment for a question that takes long", async () => {
    const { data, d } = await older();
    const slow: SqlDriver = {
      ...data,
      exec: async (sql, params) => {
        if (sql.startsWith("INSERT INTO events")) await new Promise((r) => setTimeout(r, 3_000));
        return data.exec(sql, params);
      },
    };
    const from = performance.now();
    const page = await start(slow, d, { wait: false });
    expect(performance.now() - from).toBeLessThan(2_500);
    expect(d.items.size + d.acts.size).toBeGreaterThan(0);
    await page.services.caughtUp?.();
    expect(d.items.size + d.acts.size).toBe(0);
  });
});

it("the answer to an exercise of a course is saved once, at its moment", async () => {
  const { data, d, first } = await withCard();
  await first.repo.append({
    type: "CourseImported",
    course: {
      id: "c",
      title: "Boek",
      lang: "nl",
      source: { kind: "pdf" },
      pageCount: 1,
      created: NOW,
    },
  });
  await first.repo.append({
    type: "UnitExercisesGenerated",
    courseId: "c",
    unitN: 1,
    rejected: 0,
    provider: "custom",
    model: "m",
    exercises: [
      {
        number: 1001,
        page: 1,
        instruction: "Fill in.",
        type: "gapfill",
        raw: "",
        items: [{ prompt: "Ik ____ hier.", answer: "woon", answerSource: "ai", confidence: 1 }],
      },
    ],
  });
  first.leave();
  void first.services.checkBookItem("c", 1, 1001, 0, "woon").catch(() => undefined);
  expect(d.items.get("vuurtoren.asked")).toContain("woon");

  vi.setSystemTime(NOW + HOUR);
  const second = await start(data, d);
  const answers = async () =>
    (await second.repo.events()).filter((e) => e.event.type === "BookExerciseAnswered");
  expect((await answers()).map((e) => e.event)).toMatchObject([
    { answer: "woon", correct: true, at: NOW },
  ]);
  expect(d.items.size).toBe(0);
});
