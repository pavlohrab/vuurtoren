/** Native services over a real repository: the move from Anki, a deck file, reviews, tuning. */
import { DatabaseSync } from "node:sqlite";
import { zipSync } from "fflate";
import {
  AnkiConnectClient,
  VUURTOREN_NOTETYPE,
  addStarterWords,
  readAnkiPackage,
  starterKey,
} from "@app/anki";
import {
  DEFAULT_FSRS_PARAMS,
  type DayPlan,
  type Exercise,
  type ItemRef,
  type LanguageProfile,
  UNGRADED,
  defaultProfile,
  isDone,
  meaningKey,
  nextStudyDayStart,
  openRung,
  ref,
  reviewRefs,
  studyDayStart,
} from "@app/core";
import { wordCardState } from "@app/ui";
import { type AppEvent, type SqlDriver, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { failOnce } from "@app/db/testing";
import type { NlpClient } from "@app/nlp-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunOptimizer } from "../native/optimizer.js";
import { createLiveNative } from "./liveNative.js";
import { DEFAULT_SETTINGS } from "./liveSettings.js";
import { createLiveToday } from "./liveToday.js";
import { createLiveServices } from "./live.js";
import { KNOWN_KINDS } from "./livePractice.js";
import { toEloAnswers } from "./lessonSignals.js";
import { loadStarterWords } from "./starterWords.js";
import {
  AT_9,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  cards,
  closeAll,
  saved,
  starterList,
  todaySetup,
  usedApp,
  startAny,
} from "./todayTestKit.js";
import { markFoundLevel } from "./stories.js";
import { nodeSqlite } from "./wordsInTestKit.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 1, 12);

/** An Anki with one deck of two notes; the first was learned 60 days ago and reviewed since. */
function fakeAnki() {
  const writes: string[] = [];
  const READS = new Set([
    "deckNames",
    "getDeckConfig",
    "findNotes",
    "notesInfo",
    "findModelsByName",
    "cardsInfo",
    "getReviewsOfCards",
    "retrieveMediaFile",
  ]);
  const learned = NOW - 60 * DAY;
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/api/v1")) return new Response("{}", { status: 404 });
    const { action } = JSON.parse(String(init?.body)) as { action: string };
    if (!READS.has(action)) writes.push(action);
    const result = (() => {
      switch (action) {
        case "deckNames":
          return ["Dutch", "Other"];
        case "getDeckConfig":
          return {
            new: { delays: [1, 10], perDay: 15 },
            lapse: { delays: [10] },
            rev: { maxIvl: 3650 },
          };
        case "findNotes":
          return [1, 2];
        case "notesInfo":
          return [1, 2].map((noteId) => ({
            noteId,
            modelName: "Dutch word",
            tags: [],
            fields: {
              Woord: { value: noteId === 1 ? "het huis" : "de fiets", order: 0 },
              Betekenis: { value: noteId === 1 ? "house" : "bicycle", order: 1 },
            },
            cards: [noteId * 10],
          }));
        case "findModelsByName":
          return [
            {
              id: 77,
              name: "Dutch word",
              type: 0,
              css: "",
              flds: [
                { name: "Woord", ord: 0 },
                { name: "Betekenis", ord: 1 },
              ],
              tmpls: [{ name: "Card 1", ord: 0, qfmt: "{{Woord}}", afmt: "{{Betekenis}}" }],
            },
          ];
        case "cardsInfo":
          return [
            {
              cardId: 10,
              note: 1,
              deckName: "Dutch",
              modelName: "Dutch word",
              interval: 40,
              type: 2,
              queue: 2,
              reps: 4,
              lapses: 0,
              ord: 0,
              due: 900,
            },
            {
              cardId: 20,
              note: 2,
              deckName: "Dutch",
              modelName: "Dutch word",
              interval: 0,
              type: 0,
              queue: 0,
              reps: 0,
              lapses: 0,
              ord: 0,
              due: 3,
            },
          ];
        case "getReviewsOfCards":
          return {
            10: [
              { id: learned, ease: 3, type: 0, time: 3000 },
              { id: learned + 600_000, ease: 3, type: 0, time: 3000 },
              { id: learned + 3 * DAY, ease: 3, type: 1, time: 3000 },
              { id: learned + 15 * DAY, ease: 3, type: 1, time: 3000 },
              { id: learned + 50 * DAY, ease: 4, type: 1, time: 3000 },
            ],
            20: [],
          };
        case "multi":
          // Like AnkiConnect: each action sent with version 6 answers `{ result, error }`.
          return (
            JSON.parse(String(init?.body)) as { params: { actions: unknown[] } }
          ).params.actions.map(() => ({ result: true, error: null }));
        default:
          return null;
      }
    })();
    return new Response(JSON.stringify({ result, error: null }));
  }) as typeof globalThis.fetch;
  return { client: new AnkiConnectClient({ url: "http://anki", fetch }), writes };
}

const nlp = {
  detect: async (texts: string[]) =>
    texts.map((t) => ({ lang: /^(house|bicycle|cat)$/.test(t) ? "en" : "nl", confidence: 0.9 })),
  analyzeTerms: async (_lang: string, terms: string[]) =>
    terms.map((t) => ({ key: t.split(" ").at(-1)!, aliases: [], article: t.split(" ")[0]! })),
} as unknown as NlpClient;

let repo: VuurtorenRepository | undefined;
afterEach(async () => {
  await repo?.close();
  repo = undefined;
  await closeAll();
});

/** The deck of `fakeAnki` as 0.4.x moved it in: Anki's own notes, not made Vuurtoren words. */
async function movedWith04x() {
  const first = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
  await first.live.moveFromAnki();
  const added = (await repo!.exportEvents())
    .map((e) => e.event)
    .filter((e) => e.type === "NativeNotesAdded");
  await repo!.close();
  const s = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "native"));
  await repo!.appendAll(added);
  return s;
}

/** Today's plan as Review reads it, with the settings as they come. */
const planFor = (
  r: VuurtorenRepository,
  profile: () => Promise<LanguageProfile>,
  now: () => number,
) =>
  createLiveToday({
    repo: r,
    lang: async () => "nl",
    settings: async () => DEFAULT_SETTINGS,
    profile,
    practice: { lessonFromRefs: async () => [], freshCount: async () => 0 },
    // Without a card: the words of these tests that have none are not asked.
    wordCards: {
      make: async (keys) => ({ made: new Map(), without: [...keys], later: [], soon: null }),
      ensure: async (keys) => ({ made: new Map(), without: [...keys] }),
    },
    starterWords: loadStarterWords,
    now,
  }).reviewPlan;

async function setup(
  profile: LanguageProfile,
  optimizer?: RunOptimizer,
  reviewWeek: readonly number[] = [],
  audioClip?: (id: string) => Promise<Blob | null>,
  driver: (d: SqlDriver) => SqlDriver = (d) => d,
) {
  let t = NOW;
  const r = await createRepository(driver(await createNodeDriver()), {
    deviceId: "d",
    now: () => t,
  });
  repo = r;
  await r.append({ type: "LanguageProfileSet", profile });
  const anki = fakeAnki();
  let current = profile;
  const live = createLiveNative({
    repo: r,
    plan: planFor(
      r,
      async () => current,
      () => t,
    ),
    lang: async () => "nl",
    profile: async () => current,
    saveProfile: async (p) => {
      current = p;
      await r.append({ type: "LanguageProfileSet", profile: p });
    },
    anki: async () => anki.client,
    nlp: async () => nlp,
    changed: () => undefined,
    optimizer: optimizer ?? (async () => Promise.reject(new Error("no optimizer"))),
    sqlite: nodeSqlite,
    reviewWeek: async () => reviewWeek,
    ...(audioClip ? { audioClip } : {}),
    now: () => t,
  });
  return {
    live: live.services,
    evidence: live.evidence,
    saveFoundStart: live.saveFoundStart,
    anki,
    profile: () => current,
    /** The profile that the learner saves meanwhile. */
    say: (p: LanguageProfile) => void (current = p),
    tick: (ms: number) => (t += ms),
    at: () => t,
  };
}

/** 100 review cards with 5 answers each, enough history to tune on. */
async function addHistory() {
  const notes = Array.from({ length: 100 }, (_, i) => ({
    id: 1000 + i,
    notetypeId: "t",
    fields: ["x"],
    tags: [],
  }));
  const start = NOW - 200 * DAY;
  await repo!.append({
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "apkg",
    notetypes: [{ id: "t", name: "T", kind: "standard", fields: ["F"], templates: [], css: "" }],
    notes,
    cards: notes.map((n, i) => ({
      id: n.id,
      noteId: n.id,
      ord: 0,
      deck: "D",
      position: i,
      schedule: {
        due: NOW + DAY,
        stability: 10,
        difficulty: 5,
        scheduledDays: 10,
        learningSteps: 0,
        reps: 5,
        lapses: 0,
        state: 2,
        lastReview: NOW - 160 * DAY,
      },
    })),
    reviews: notes.flatMap((n) =>
      [0, 1, 4, 12, 40].map((d, k) => ({
        cardId: n.id,
        at: start + d * DAY,
        rating: 3 as const,
        kind: k === 0 ? ("learn" as const) : ("review" as const),
        durationMs: 1000,
      })),
    ),
  });
}

/** A deck file with one new card: de kat, cat, and a picture. */
function oneWordDeck(word = "de kat") {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE col (crt INTEGER, models TEXT, decks TEXT, dconf TEXT)");
  db.exec("CREATE TABLE notes (id INTEGER, mid INTEGER, flds TEXT, tags TEXT)");
  db.exec(
    "CREATE TABLE cards (id INTEGER, nid INTEGER, did INTEGER, ord INTEGER, type INTEGER, queue INTEGER, due INTEGER, ivl INTEGER, odue INTEGER, odid INTEGER)",
  );
  db.exec(
    "CREATE TABLE revlog (id INTEGER, cid INTEGER, ease INTEGER, type INTEGER, time INTEGER)",
  );
  const models = {
    5: {
      id: 5,
      name: "Basic",
      type: 0,
      css: "",
      flds: [
        { name: "Front", ord: 0 },
        { name: "Back", ord: 1 },
      ],
      tmpls: [
        {
          name: "Card 1",
          ord: 0,
          qfmt: "{{Front}}",
          afmt: '{{FrontSide}}<hr>{{Back}}<img src="k.png">',
        },
      ],
    },
  };
  db.prepare("INSERT INTO col VALUES (?,?,?,?)").run(
    NOW / 1000 - 100 * 86400,
    JSON.stringify(models),
    JSON.stringify({ 1: { id: 1, name: "Words", conf: 1, dyn: 0 } }),
    JSON.stringify({ 1: { new: { delays: [1, 10], perDay: 20 } } }),
  );
  db.prepare("INSERT INTO notes VALUES (1, 5, ?, '')").run(`${word}\x1fcat`);
  db.prepare("INSERT INTO cards VALUES (11, 1, 1, 0, 0, 0, 1, 0, 0, 0)").run();
  return zipSync({
    "collection.anki2": db.serialize(),
    media: new TextEncoder().encode('{"0":"k.png"}'),
    0: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  });
}

describe("native services", () => {
  it("lists due words, shows a word's reviews and undoes stored answers one by one", async () => {
    const { live, tick } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await live.moveFromAnki();
    expect(await live.lastReview()).toBeNull();
    // fiets (card 20) answered Again at NOW: learning, due a minute later (long past now).
    const first = await live.answerReview(20, 1, 1500);
    tick(30_000);
    const second = await live.answerReview(20, 3, 1500);
    expect(await live.lastReview()).toMatchObject({ cardId: 20, reviewId: second.reviewId });

    // The rest of the app over the same database (no language server: the form itself).
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);
    const due = await app.dueWords();
    expect(due.map((w) => w.key)).toContain("fiets");
    expect(due.find((w) => w.key === "fiets")?.due).toBeLessThan(Date.now());
    const entry = await app.inspectWord("fiets");
    expect(entry.anki.reviews?.map((r) => r.rating)).toEqual([3, 1]);
    expect(entry.anki.reviews?.[1]?.interval).toBe("1m");
    // The first answer, however many are listed.
    expect(entry.anki.since).toBe(entry.anki.reviews?.[1]?.at);
    vi.unstubAllGlobals();

    await live.undoReview(20, (await live.lastReview())!.reviewId);
    expect(await live.lastReview()).toMatchObject({ reviewId: first.reviewId });
    await live.undoReview(20, first.reviewId);
    expect(await live.lastReview()).toBeNull();
  });

  it("Learn it again: a word marked known gets new cards and comes back", async () => {
    const { live } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await live.moveFromAnki();
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);
    await app.markKnown(await app.inspectWord("fiets"));
    const known = await app.inspectWord("fiets");
    expect(known.state).toBe("known");
    await app.relearnWord!(known);
    // Said in the event, so that older answers from a later import do not count.
    const written = (await repo!.exportEvents()).map((e) => e.event);
    expect(written.findLast((e) => e.type === "NativeCardsChanged")).toMatchObject({ again: true });
    const again = await app.inspectWord("fiets");
    expect(again.state).not.toBe("known");
    expect(again.anki.status).toBe("new");
    // The card, not studied yet, is "unknown" in the real classification and still says so.
    expect(
      wordCardState({ entry: again, error: null, native: true, busy: false, canUndo: null }).line,
    ).toBe("New card");
    vi.unstubAllGlobals();
  });

  it("a word that moved in brings the learner's sentence and notes to the word card", async () => {
    await setup(defaultProfile("nl", [], "native"));
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);
    await repo!.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "anki",
      notetypes: [VUURTOREN_NOTETYPE],
      notes: [
        {
          id: 71,
          notetypeId: VUURTOREN_NOTETYPE.id,
          fields: ["boot", "boat", "De boot vaart.", "", "", ""],
          tags: [],
          key: "boot",
          gloss: "boat",
          sentence: "De boot vaart.",
          sentenceAudio: "sentence-boot",
          more: {
            glosses: ["ship"],
            sentences: [{ text: "Mijn boot is lek.", translation: "My boat leaks." }],
            fields: ["van oma"],
          },
        },
      ],
      cards: [{ id: 72, noteId: 71, ord: 0, deck: "Dutch", position: 0 }],
    });
    expect((await app.inspectWord("boot")).anki.further).toEqual({
      before: [{ text: "Mijn boot is lek.", translation: "My boat leaks." }],
      after: [],
      texts: ["ship", "van oma"],
    });
    vi.unstubAllGlobals();
  });

  it("a card is known by you while I know it is newer than its last answer", async () => {
    const { live, tick } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await live.moveFromAnki();
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);
    const look = async () => (await app.inspectWord("huis")).anki.knownByYou ?? false;
    expect(await look()).toBe(false);
    const { undo } = await app.markKnown(await app.inspectWord("huis"));
    expect(await look()).toBe(true);
    await app.undoKnown!(undo!);
    expect(await look()).toBe(false);

    await app.markKnown(await app.inspectWord("huis"));
    expect(await look()).toBe(true);
    // The word stays known, now by its answer.
    tick(Date.now() - NOW + 60_000);
    await live.answerReview(10, 3, 1500);
    expect((await app.inspectWord("huis")).state).toBe("known");
    expect(await look()).toBe(false);
    vi.unstubAllGlobals();
  });

  it("I know it keeps a word due in a year and moves one due in three days; Undo and a rebuild", async () => {
    const { live } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await live.moveFromAnki();
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);
    const card = async () => (await repo!.nativeCard("nl", 10))!.card.schedule!;
    for (const inDays of [365, 3]) {
      const before = { ...(await card()), due: Date.now() + inDays * DAY, stability: inDays };
      await repo!.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: [{ cardId: 10, schedule: before }],
      });
      const { undo } = await app.markKnown(await app.inspectWord("huis"));
      const after = await card();
      const days = (after.due - after.lastReview) / DAY;
      if (inDays === 365) {
        expect([after.due, after.stability]).toEqual([before.due, 365]);
      } else {
        expect(days).toBeGreaterThanOrEqual(21);
        expect(days).toBeLessThanOrEqual(35);
      }
      expect(after.scheduledDays).toBe(Math.round(days));
      // The event holds the kept date too, for an app that applies it as written.
      const written = (await repo!.exportEvents()).at(-1)!.event;
      expect(written).toMatchObject({ reason: "known", changes: [{ schedule: after }] });
      await repo!.rebuild();
      expect(await card()).toEqual(after);
      await app.undoKnown!(undo!);
      expect(await card()).toEqual(before);
    }
    vi.unstubAllGlobals();
  });

  it("I know it, Undo, Learn it again, tuning and Remove work on a merged word", async () => {
    const optimizer = vi.fn<RunOptimizer>(async (seqs) => ({
      params: DEFAULT_FSRS_PARAMS.map((w, i) => (i < 4 ? w * 2 : w)),
      reviews: seqs.length,
      logLoss: 0.3,
      rmse: 0.02,
      previousLogLoss: 0.35,
      previousRmse: 0.04,
      improved: true,
    }));
    const { live } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"), optimizer);
    await live.moveFromAnki();
    const { notetypes, notes } = await repo!.nativeCollection("nl", []);
    await repo!.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "vuurtoren",
      notetypes,
      decks: [],
      notes: [{ ...notes.find((n) => n.id === 1)!, id: 900 }],
      cards: [{ id: 9000, noteId: 900, ord: 0, deck: "Dutch", position: 0 }],
    });
    const schedule = (await repo!.nativeCard("nl", 10))!.card.schedule!;
    await repo!.append({
      type: "NativeCardsMerged",
      lang: "nl",
      merges: [
        {
          keep: 1,
          from: [900],
          fill: {},
          more: {},
          cards: [
            {
              card: 10,
              from: [9000],
              before: [
                {
                  lastReview: schedule.lastReview,
                  due: schedule.due,
                  stability: schedule.stability,
                },
                null,
              ],
              schedule,
              suspended: false,
            },
          ],
          moves: [],
        },
      ],
    });
    const now = async () => (await repo!.nativeCard("nl", 10))!.card.schedule;
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    const app = createLiveServices(repo!);

    const { undo } = await app.markKnown(await app.inspectWord("huis"));
    expect(await now()).not.toEqual(schedule);
    await app.undoKnown!(undo!);
    expect(await now()).toEqual(schedule);

    await addHistory();
    await live.autoTune();
    const tuned = (await now())!;
    expect(tuned.stability).not.toBe(schedule.stability);
    expect(tuned.due).toBe(schedule.due);

    await app.relearnWord!(await app.inspectWord("huis"));
    expect(await now()).toBeUndefined();

    await app.removeWord!(1);
    expect(await repo!.nativeCard("nl", 10)).toBeNull();
    // An app that skips the merge still shows the other note, so the removal names it too.
    const last = (await repo!.exportEvents()).at(-1)!.event;
    expect(last).toMatchObject({ type: "NativeNotesRemoved", noteIds: [1, 900], merged: [900] });
    vi.unstubAllGlobals();
  });

  it("moves from Anki: notes, cards and history come in, Anki is not written", async () => {
    const connected = defaultProfile("nl", [{ deck: "Dutch" }], "connected");
    const { live, anki, profile } = await setup(connected);
    expect((await live.reviewOverview()).native).toBe(false);
    const summary = await live.moveFromAnki();
    expect(summary).toMatchObject({ notes: 2, cards: 2, reviews: 5, vocabNotes: 2 });
    expect(anki.writes).toEqual([]);
    expect(profile().mode).toBe("native");
    expect((await repo!.languageProfile("nl"))?.mode).toBe("native");
    // The replayed history makes "huis" known; "fiets" is a new card.
    const model = await repo!.learnerModel("nl");
    expect(model.get("huis")?.state).toBe("known");
    expect(model.get("fiets")?.state).toBe("unknown");
    // The card keeps its Anki ids.
    expect((await repo!.nativeCard("nl", 10))?.note.id).toBe(1);
    // Both are words of the levels, and the deck's own options stay with it.
    const decks = await live.nativeDecks();
    expect(decks.filter((d) => d.total).map((d) => [d.name, d.total, d.fresh])).toEqual([
      ["Vuurtoren · Woorden 1–500", 1, 0],
      ["Vuurtoren · Woorden 1001–1500", 1, 1],
    ]);
    expect(decks.find((d) => d.name === "Dutch")?.options.newPerDay).toBe(15);
  });

  it("imports a deck file, reviews with intervals, and undoes an answer", async () => {
    const { live, tick } = await setup(defaultProfile("nl"));
    // A word no list has, and no dictionary to ask: its card stays as the file has it.
    const apkg = oneWordDeck("de blaaskat");
    const { token, decks } = await live.openPackage(new File([apkg], "words.apkg"));
    expect(decks).toEqual([{ name: "Words", notes: 1, cards: 1, reviews: 0 }]);
    expect(await live.importPackage(token, ["Words"])).toMatchObject({ cards: 1, media: 1 });

    const q = await live.reviewQueue();
    expect(q).toMatchObject({ due: 0, fresh: 1 });
    const card = q.cards[0]!;
    expect(card).toMatchObject({ layout: "vocab", word: "de blaaskat", gloss: "cat", isNew: true });
    // It came from a deck file, so the review shows its deck.
    expect(card.fromAnki).toBe(true);
    expect(card.intervals).toEqual({ 1: "1m", 2: "6m", 3: "10m", 4: expect.stringMatching(/d$/) });
    const blob = await live.mediaFile(card.media["k.png"]!);
    expect(blob?.type).toBe("image/png");

    const { reviewId } = await live.answerReview(card.cardId, 1, 4000);
    tick(1000);
    // It comes forward, as nothing else is left, and an hour later it is still there (307).
    for (const wait of [0, 60 * 60_000]) {
      tick(wait);
      const after = await live.reviewQueue();
      expect(after).toMatchObject({ due: 0, fresh: 0, waiting: 0, steps: 1 });
      expect(after.cards).toMatchObject([{ cardId: 11, isNew: false }]);
      expect(after.cards[0]!.intervals).toMatchObject({ 1: "1m", 3: "10m" });
    }
    await live.undoReview(card.cardId, reviewId);
    const undone = await live.reviewQueue();
    expect(undone).toMatchObject({ fresh: 1 });
    expect(undone.cards[0]).toMatchObject({ cardId: 11, isNew: true });
  });

  it("makes Anki words Vuurtoren words: same cards and reviews, into the levels", async () => {
    const { live } = await movedWith04x();
    const before = await repo!.nativeCard("nl", 10);
    expect(await live.ankiConversion()).toMatchObject({
      words: 2,
      levels: 2,
      rarer: 0,
      stay: 0,
      example: {
        before: { word: "het huis", gloss: "house", deck: "Dutch", reviews: 5 },
        after: { headword: "het huis", deck: "Vuurtoren · Woorden 1–500" },
      },
    });
    expect(await live.convertAnkiWords()).toBe(2);
    const after = await repo!.nativeCard("nl", 10);
    expect(after?.note).toMatchObject({ id: 1, notetypeId: "vuurtoren-word", key: "huis" });
    expect(after?.card).toMatchObject({
      deck: "Vuurtoren · Woorden 1–500",
      schedule: before?.card.schedule,
    });
    expect((await repo!.nativeStats("nl")).reviews).toBe(5);
    expect((await live.wordSources()).fromAnki.sort()).toEqual(["fiets", "huis"]);
    // Done: nothing left to convert.
    expect(await live.ankiConversion()).toMatchObject({ words: 0 });
  });

  it("moves back to Anki: notes Anki has stay, reviewed cards get their due date, the profile is connected", async () => {
    const { live, anki, profile } = await setup(
      defaultProfile("nl", [{ deck: "Dutch" }], "connected"),
    );
    await live.moveFromAnki();
    expect(profile().mode).toBe("native");
    const r = await live.moveToAnki(false);
    expect(r).toEqual({ added: 0, existing: 2, skipped: 0, scheduled: 1, reviews: 0 });
    expect(anki.writes).toEqual(["multi"]);
    expect(profile().mode).toBe("connected");
    expect(profile().sources.map((s) => s.deck)).toEqual(["Dutch"]);
    await expect(live.moveToAnki(false)).rejects.toThrow(/already in Anki/);
  });

  it("spreads a review's due date away from lighter days", async () => {
    // Only Sunday takes reviews.
    const { live } = await setup(
      defaultProfile("nl", [{ deck: "Dutch" }], "connected"),
      undefined,
      [0, 0, 0, 0, 0, 0, 1],
    );
    await live.moveFromAnki();
    await live.answerReview(10, 3, 2000);
    const s = (await repo!.nativeCard("nl", 10))!.card.schedule!;
    expect(s.scheduledDays).toBeGreaterThan(7);
    expect(new Date(studyDayStart(s.due)).getDay()).toBe(0);
  });

  it("lets Practice and blanks answer the word's due card, once a day", async () => {
    const { live, evidence, tick, at } = await setup(
      defaultProfile("nl", [{ deck: "Dutch" }], "connected"),
    );
    await live.moveFromAnki();
    const before = (await repo!.nativeCard("nl", 10))!.card.schedule!;
    // Not due yet: a right answer changes nothing.
    expect(await evidence.cloze("huis", true, false)).toBe(false);
    tick(before.due - at() + 60_000);
    const card = { id: 10, since: studyDayStart(at()) };
    expect(await evidence.exercise("huis", "good", 3000, card)).toBe(true);
    const after = (await repo!.nativeCard("nl", 10))!.card.schedule!;
    expect(after.lastReview).toBe(at());
    expect(after.due).toBeGreaterThan(before.due);
    // One answer per word a day; the blank of the same word is not counted again.
    expect(await evidence.cloze("huis", true, false)).toBe(false);
    // Also a wrong one, which would count on a card that is not due.
    expect(await evidence.cloze("huis", false, false)).toBe(false);
    expect((await repo!.nativeReviews("nl")).at(-1)).toMatchObject({ cardId: 10, rating: 3 });
    // A new card is never introduced by a blank.
    expect(await evidence.cloze("fiets", false, false)).toBe(false);
  });

  it("counts a wrong answer on a card that is not due", async () => {
    const { live, evidence } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await live.moveFromAnki();
    expect(await evidence.cloze("huis", false, false)).toBe(true);
    expect((await repo!.nativeCard("nl", 10))!.card.schedule!.state).toBe(3);
  });

  it("reading and lookups move no review date", async () => {
    const { evidence } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    expect("pageRead" in evidence).toBe(false);
    expect("lookup" in evidence).toBe(false);
  });

  it("leaves connected learners' cards alone", async () => {
    const { evidence } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    // A connected learner who holds a due card of the app, so the mode is what stops it.
    await repo!.append(cards([{ key: "huis", id: 10, due: NOW }]));
    const card = { id: 10, since: studyDayStart(NOW) };
    expect(await evidence.exercise("huis", "again", 1000, card)).toBe(false);
    expect(await evidence.cloze("huis", false, false)).toBe(false);
    expect(await repo!.nativeReviews("nl")).toEqual([]);
  });

  it("exports moved cards with their history to an .apkg that reads back", async () => {
    const { live } = await movedWith04x();
    const q = await live.reviewQueue();
    await live.answerReview(q.cards[0]!.cardId, 3, 2500);
    const { bytes, fileName, summary } = await live.exportPackage([]);
    expect(fileName).toMatch(/^Vuurtoren-\d{4}-\d\d-\d\d\.apkg$/);
    expect(summary).toMatchObject({ notes: 2, cards: 2, reviews: 6 });
    const col = await readAnkiPackage(bytes, nodeSqlite().open);
    expect(col.decks.map((d) => d.name)).toContain("Dutch");
    expect(col.cards.map((c) => c.id).sort()).toEqual([10, 20]);
    expect(col.reviews).toHaveLength(6);
    // Only one deck: its name in the file.
    expect((await live.exportPackage(["Dutch"])).fileName).toMatch(/^Dutch-/);
  });

  it("tuning whose memory failed to save recomputes the memory when it runs again", async () => {
    const optimizer = vi.fn<RunOptimizer>(async (seqs) => ({
      params: DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 2 : w)),
      reviews: seqs.reduce((n, s) => n + s.ratings.length - 1, 0),
      logLoss: 0.3,
      rmse: 0.02,
      previousLogLoss: 0.35,
      previousRmse: 0.04,
      improved: true,
    }));
    // The disk fails once, on the cards' new memory, after the parameters were written.
    const { live } = await setup(defaultProfile("nl"), optimizer, [], undefined, (d) =>
      failOnce(d, (type) => type === "NativeCardsChanged"),
    );
    await addHistory();
    await expect(live.autoTune()).rejects.toThrow("Disk is full");
    await live.autoTune();
    expect((await repo!.nativeCard("nl", 1000))?.card.schedule?.stability).not.toBe(10);
  });

  it("tunes by itself once the history is long enough, and recomputes memory", async () => {
    const optimizer = vi.fn<RunOptimizer>(async (seqs) => ({
      params: DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 2 : w)),
      reviews: seqs.reduce((n, s) => n + s.ratings.length - 1, 0),
      logLoss: 0.3,
      rmse: 0.02,
      previousLogLoss: 0.35,
      previousRmse: 0.04,
      improved: true,
    }));
    const { live } = await setup(defaultProfile("nl"), optimizer);
    expect(await live.autoTune()).toBeNull();
    await addHistory();
    const r = await live.autoTune();
    expect(r).toMatchObject({ tuned: true, improved: true, reviewsUsed: 400, history: 500 });
    expect(optimizer).toHaveBeenCalledTimes(1);
    const card = await repo!.nativeCard("nl", 1000);
    expect(card?.card.schedule?.due).toBe(NOW + DAY);
    expect(card?.card.schedule?.stability).not.toBe(10);
    // Not again until 30 days or 500 more answers.
    expect(await live.autoTune()).toBeNull();
    // Memory travels as stability and difficulty for the parameters used, not a schedule.
    const memory = (await repo!.exportEvents()).find(
      (e) => e.event.type === "NativeCardsChanged",
    )?.event;
    expect(memory).toMatchObject({ reason: "memory", params: expect.any(Array) });
    expect(memory?.type === "NativeCardsChanged" && memory.changes[0]).toEqual({
      cardId: 1000,
      memory: {
        stability: card?.card.schedule?.stability,
        difficulty: card?.card.schedule?.difficulty,
        lastReview: NOW - 160 * DAY,
      },
    });
    expect((await live.tuning()).logLoss).toBe(0.3);
    // Another device tuned a moment ago with less history (synced): not here as well.
    await repo!.append({
      type: "FsrsParamsSet",
      lang: "nl",
      params: [...DEFAULT_FSRS_PARAMS],
      reviews: 100,
      historySize: 0,
    });
    expect(await live.autoTune()).toBeNull();
  });

  it("leaves the memory of a card that was marked or missed after its last answer", async () => {
    // "I know it" and a missed check are no answers: a replay of the answers would lose them.
    const { live } = await setup(defaultProfile("nl"), async () => ({
      params: DEFAULT_FSRS_PARAMS.map((w, i) => (i === 0 ? w * 2 : w)),
      reviews: 400,
      logLoss: 0.3,
      rmse: 0.02,
      previousLogLoss: 0.35,
      previousRmse: 0.04,
      improved: true,
    }));
    await addHistory();
    const card = async (id: number) => (await repo!.nativeCard("nl", id))!.card.schedule!;
    const marked = { ...(await card(1000)), stability: 0.4, lastReview: NOW - DAY };
    await repo!.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [{ cardId: 1000, schedule: marked }],
    });
    await live.autoTune();
    expect((await card(1000)).stability).toBe(0.4);
    expect((await card(1001)).stability).not.toBe(10);
  });
});

describe("audio on cards of an imported deck", () => {
  it("says the note's word with the answer, unless the card's own sound is there", async () => {
    const { live } = await setup({ ...defaultProfile("nl"), mode: "native" });
    const tmpl = { name: "Card 1", front: "{{Front}}", back: "{{Back}}" };
    await repo!.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "apkg",
      notetypes: [
        {
          id: "t",
          name: "Basic",
          kind: "standard",
          fields: ["Front", "Back"],
          templates: [tmpl],
          css: "",
        },
      ],
      notes: [
        {
          id: 1,
          notetypeId: "t",
          fields: ["house", "huis"],
          tags: [],
          key: "huis",
          article: "het",
        },
        { id: 2, notetypeId: "t", fields: ["bike [sound:f.mp3]", "fiets"], tags: [], key: "fiets" },
        // Names a sound the package did not bring: the word is said instead.
        { id: 3, notetypeId: "t", fields: ["cat [sound:k.mp3]", "kat"], tags: [], key: "kat" },
      ],
      cards: [
        { id: 1, noteId: 1, ord: 0, deck: "D", position: 0 },
        { id: 2, noteId: 2, ord: 0, deck: "D", position: 1 },
        { id: 3, noteId: 3, ord: 0, deck: "D", position: 2 },
      ],
      media: { "f.mp3": "a".repeat(64) },
      reviews: [],
    });
    const { cards } = await live.reviewQueue();
    const house = cards.find((c) => c.cardId === 1)!;
    expect(house.layout).toBe("template");
    expect(house.spoken).toBe("het huis");
    expect(house.wordAudio).toMatch(/^word-[0-9a-f]{16}$/);
    expect(cards.find((c) => c.cardId === 2)!.spoken).toBeUndefined();
    expect(cards.find((c) => c.cardId === 3)!.spoken).toBe("kat");
  });
});

describe("starter words", () => {
  const native = () => ({ ...defaultProfile("nl"), mode: "native" as const });

  const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it("adds every level once, in order of rank, and opens none", async () => {
    const { live } = await setup(native());
    const first = await live.addStarterLevels({ levels: ALL });
    expect(first).toEqual({ added: 5270, skipped: 0 });
    expect(await live.starterLevels()).toEqual({ held: ALL, all: 10, from: 1 });
    const decks = await live.nativeDecks();
    expect(decks.map((d) => [d.name, d.fresh, d.options.newPerDay]).slice(0, 3)).toEqual([
      ["Vuurtoren · Woorden 1–500", 500, 0],
      ["Vuurtoren · Woorden 501–1000", 564, 0],
      ["Vuurtoren · Woorden 1001–1500", 553, 0],
    ]);
    expect(decks.at(-1)!.fresh).toBe(458);
    const queue = await live.reviewQueue();
    // Today's first day, whatever the decks' own limits say.
    expect(queue.fresh).toBe(10);
    expect(queue.cards.slice(0, 3).map((c) => c.word)).toEqual(["de", "zijn", "van"]);
    // Cards the app made carry no Anki origin (the review screen shows no deck line for them).
    expect(queue.cards.every((c) => !c.fromAnki)).toBe(true);
    // Nothing is marked known.
    expect(queue.due).toBe(0);

    // Twice: nothing new.
    expect(await live.addStarterLevels({ levels: ALL })).toEqual({ added: 0, skipped: 5270 });
    expect((await repo!.nativeStats("nl")).cards).toBe(5270);
  });

  it("a card knows where its word stands in its sentence", async () => {
    const { live } = await setup(native());
    await addStarterWords((e) => repo!.append(e), {
      lang: "nl",
      words: [
        {
          rank: 178,
          word: "zeker",
          pos: "adverb",
          gloss: "probably",
          sentence: "Ze is zeker al thuis.",
          translation: "She's probably home already.",
          mark: [6, 11],
        },
      ],
      levels: [1],
      held: new Map(),
    });
    const [card] = (await live.reviewQueue()).cards;
    expect(card!.sentence!.slice(...card!.sentenceHighlight!)).toBe("zeker");
  });

  it("brings starter cards made from the list as it shipped up to date, once", async () => {
    const { live } = await setup(native());
    const shipped = {
      rank: 178,
      word: "zeker",
      pos: "adverb",
      gloss: "probably",
      sentence: "Ze is zeker al thuis.",
      translation: "She's probably home already.",
      mark: [6, 11] as [number, number],
    };
    await addStarterWords((e) => repo!.append(e), {
      lang: "nl",
      words: [shipped],
      levels: [1],
      held: new Map(),
    });
    await live.reviewOverview();
    const note = async () =>
      (await repo!.nativeWordNotes("nl")).find((n) => n.note.key === "zeker")!.note;
    expect((await note()).gloss).toBe("certainly, sure");
    const append = vi.spyOn(repo!, "append");
    await live.reviewOverview();
    expect(append.mock.calls.filter(([e]) => e.type === "NativeNotesRevised")).toEqual([]);
  });

  /** A new session over the same database and device storage. */
  const sessionOn = (kept: Map<string, string>) =>
    createLiveNative({
      repo: repo!,
      storage: {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => void kept.set(k, v),
        removeItem: (k: string) => void kept.delete(k),
      },
      lang: async () => "nl",
      plan: planFor(
        repo!,
        async () => native(),
        () => NOW,
      ),
      profile: async () => native(),
      saveProfile: async () => undefined,
      anki: async () => Promise.reject(new Error("no anki")),
      nlp: async () => nlp,
      changed: () => undefined,
      optimizer: async () => Promise.reject(new Error("no optimizer")),
      sqlite: nodeSqlite,
      now: () => NOW,
    }).services;
  /** The stored check, changed by `edit`. */
  const editCheck = (kept: Map<string, string>, edit: (v: Record<string, unknown>) => void) => {
    const [key, value] = [...kept].find(([k]) => k.startsWith("vuurtoren.starterChecked."))!;
    const stored = JSON.parse(value) as Record<string, unknown>;
    edit(stored);
    kept.set(key, JSON.stringify(stored));
  };

  it("checks the starter revisions once per revisions file, not every session", async () => {
    const { live } = await setup(native());
    await live.addStarterLevels({ levels: [1] });
    const kept = new Map<string, string>();
    const session = () => sessionOn(kept);
    const read = vi.spyOn(repo!, "nativeWordNotes");
    await session().reviewOverview();
    expect(read).toHaveBeenCalledTimes(1);
    // The next session, same file, levels and notes: the 4 MB read is skipped.
    await session().reviewOverview();
    expect(read).toHaveBeenCalledTimes(1);
    // Another level held: checked again, once.
    await live.addStarterLevels({ levels: [2] });
    await session().reviewOverview();
    await session().reviewOverview();
    expect(read).toHaveBeenCalledTimes(2);
    // Another database on this device (a new device id) is checked for itself.
    editCheck(kept, (v) => (v["db"] = "other"));
    await session().reviewOverview();
    expect(read).toHaveBeenCalledTimes(3);
    // A check from an older build (a lower version) runs again.
    editCheck(kept, (v) => (v["v"] = Number(v["v"]) - 1));
    await session().reviewOverview();
    await session().reviewOverview();
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("revises old-text starter notes that come in by sync after the check", async () => {
    await setup(native());
    const words = await loadStarterWords();
    // Level 1 held with the current text: checked, nothing to revise.
    await addStarterWords((e) => repo!.append(e), {
      lang: "nl",
      words: [words.find((w) => w.word === "de")!],
      levels: [1],
      held: new Map(),
    });
    const kept = new Map<string, string>();
    await sessionOn(kept).reviewOverview();
    // Another device, on the list as it shipped, adds a word of the same level.
    await addStarterWords((e) => repo!.append(e), {
      lang: "nl",
      words: [
        {
          rank: 178,
          word: "zeker",
          pos: "adverb",
          gloss: "probably",
          sentence: "Ze is zeker al thuis.",
          translation: "She's probably home already.",
          mark: [6, 11],
        },
      ],
      levels: [1],
      held: new Map(),
    });
    await sessionOn(kept).reviewOverview();
    const zeker = (await repo!.nativeWordNotes("nl")).find((n) => n.note.key === "zeker")!;
    expect(zeker.note.gloss).toBe("certainly, sure");
  });

  it("gives a learner who has the levels the cards of second meanings", async () => {
    const { live } = await setup(native());
    const words = await loadStarterWords();
    const bank = words.find((w) => w.word === "bank")!;
    expect(bank.second).toBeDefined();
    await addStarterWords((e) => repo!.append(e), {
      lang: "nl",
      // The list as it shipped, before words had second meanings.
      words: words.map((w) => {
        const shipped = { ...w };
        delete shipped.second;
        return shipped;
      }),
      levels: [1, 2, 3],
      held: new Map(),
    });
    await live.reviewOverview();
    const keys = (await repo!.nativeWordNotes("nl")).map((n) => n.note.key);
    expect(keys).toContain(meaningKey("bank", bank.second!.sense));
  });

  it("keeps the chosen start level, and opens or closes no starter level", async () => {
    const { live } = await setup(native());
    await live.addStarterLevels({ levels: ALL, from: 3 });
    expect((await live.starterLevels()).from).toBe(3);
    const perDay = async () => (await live.nativeDecks()).map((d) => d.options.newPerDay);
    expect(await perDay()).toEqual(ALL.map(() => 0));
    // The new words come from that level.
    const queue = await live.reviewQueue();
    expect([...new Set(queue.cards.map((c) => c.deck))]).toEqual(["Vuurtoren · Woorden 1001–1500"]);
    // No card is known or scheduled: the reader's evidence marks words known.
    expect(queue.due).toBe(0);
    await live.setStarterFrom(1);
    expect((await live.starterLevels()).from).toBe(1);
    expect(await perDay()).toEqual(ALL.map(() => 0));
  });

  it("a level opened on a 0.4.x device stays as it is", async () => {
    const { live } = await setup(native());
    await live.addStarterLevels({ levels: [1, 2] });
    const [, second] = await live.nativeDecks();
    await live.setDeckOptions(second!.name, { ...second!.options, newPerDay: 20 });
    await live.setStarterFrom(1);
    await live.reviewQueue();
    expect((await live.nativeDecks()).map((d) => d.options.newPerDay)).toEqual([0, 20]);
  });

  it("a new target recall keeps the deck's stored new per day", async () => {
    const { live } = await setup(native());
    await live.addStarterLevels({ levels: [1] });
    const [deck] = await live.nativeDecks();
    await live.setDeckOptions(deck!.name, { ...deck!.options, newPerDay: 7 });
    const [stored] = await live.nativeDecks();
    await live.setDeckOptions(stored!.name, { ...stored!.options, desiredRetention: 0.85 });
    expect((await repo!.nativeDecks("nl", NOW))[0]!.options).toMatchObject({
      newPerDay: 7,
      desiredRetention: 0.85,
    });
  });

  it("does not add new cards to a finished Today plan, even after recreating services", async () => {
    const { live } = await setup(native());
    const storage = localStorage;
    storage.removeItem("vuurtoren.today.words.nl");
    try {
      await live.addStarterLevels({ levels: [1] });
      const first = createLiveServices(repo!, { platform: { storage, fetch } });
      expect((await first.reviewOverview()).fresh).toBe(10);
      // Good twice: the second one ends the steps of a new word.
      const asked = (await first.reviewQueue()).cards;
      for (const c of [...asked, ...asked]) await first.answerReview(c.cardId, 3, 1000);
      expect(await first.reviewOverview()).toMatchObject({ fresh: 0, waiting: 0 });
      await live.addStarterLevels({ levels: [2] });
      const reopened = createLiveServices(repo!, { platform: { storage, fetch } });
      expect((await reopened.reviewOverview()).fresh).toBe(0);
      expect((await reopened.reviewQueue()).cards).toEqual([]);
      expect((await reopened.reviewQueue({ kind: "new", count: 2 })).cards).toHaveLength(2);
    } finally {
      storage.removeItem("vuurtoren.today.words.nl");
    }
  });

  it("Words' Due folder holds the cards Due today counts, today's new ones too", async () => {
    const { live } = await setup(native());
    await live.addStarterLevels({ levels: [1] });
    const storage = localStorage;
    storage.removeItem("vuurtoren.today.words.nl");
    try {
      vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
      const app = createLiveServices(repo!, { platform: { storage, fetch } });
      const today = await app.reviewOverview();
      expect(today.fresh).toBeGreaterThan(0);
      expect((await app.dueWords()).length).toBe(today.due + today.fresh);
      // A card in a step is in both, and leaves both when its steps are done.
      const [card] = (await app.reviewQueue()).cards;
      for (const waiting of [1, 0]) {
        await app.answerReview(card!.cardId, 3, 1000);
        const after = await app.reviewOverview();
        expect(after).toMatchObject({ due: today.due, fresh: today.fresh - 1, waiting });
        expect((await app.dueWords()).length).toBe(after.due + after.fresh + waiting);
      }
    } finally {
      vi.unstubAllGlobals();
      storage.removeItem("vuurtoren.today.words.nl");
    }
  });

  it("an export that is stopped asks for no more recordings and gives no file", async () => {
    const stop = new AbortController();
    const pack = vi.fn(async () => {
      stop.abort();
      return null;
    });
    const { live } = await setup(native(), undefined, [], pack);
    await live.addStarterLevels({ levels: [1] });
    pack.mockClear();
    await expect(live.exportPackage([], undefined, stop.signal)).rejects.toThrow(/abort/i);
    expect(pack).toHaveBeenCalledOnce();
  });

  it("exports the audio pack's clips as Anki sounds when they exist", async () => {
    // A fake pack with the clip of "de" (rank 1) only.
    const pack = vi.fn(async (id: string) =>
      id === "word-600ccd1b71569232" ? new Blob([new Uint8Array([9, 9])]) : null,
    );
    const { live } = await setup(native(), undefined, [], pack);
    await live.addStarterLevels({ levels: [1] });
    const queue = await live.reviewQueue();
    expect(queue.cards[0]).toMatchObject({
      word: "de",
      spoken: "de",
      wordAudio: "word-600ccd1b71569232",
    });
    const { bytes, summary } = await live.exportPackage(["Vuurtoren · Woorden 1–500"]);
    expect(summary.media).toBe(1);
    const col = await readAnkiPackage(bytes, nodeSqlite().open);
    const de = col.notes.find((n) => n.fields[0]?.startsWith("de["))!;
    expect(de.fields[0]).toBe("de[sound:word-600ccd1b71569232.mp3]");
    expect(col.notes.filter((n) => n.fields.join("").includes("[sound:"))).toHaveLength(1);
  });
});

describe("a card answered today comes back until its steps are done (307)", () => {
  const MIN = 60_000;
  const tomorrow = nextStudyDayStart(NOW);

  async function withCard<S>(s: S) {
    const card = async (id: number) => (await repo!.nativeCard("nl", id))!.card;
    return { ...s, card };
  }

  const setupBeforeMove = async () =>
    withCard(await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected")));

  /** The deck moved from Anki: card 10 is in review, card 20 is new and in no level. */
  async function moved() {
    const s = await withCard(await movedWith04x());
    /** The queue as the Review screen asks for it after answering `ids` in this run. */
    const run = async (ids: number[]) =>
      s.live.reviewQueue(undefined, { day: studyDayStart(s.at()), ids });
    const ids = async (ids: number[] = []) => (await run(ids)).cards.map((c) => c.cardId);
    return { ...s, run, ids };
  }

  it("a failed new card that nobody answered again is there the next day, at its first step", async () => {
    const { live, tick, card, ids } = await moved();
    await live.reviewQueue();
    await live.answerReview(20, 1, 3000);
    expect((await card(20)).schedule!).toMatchObject({ learningSteps: 0, due: NOW + MIN });
    tick(15 * MIN);
    expect(await ids()).toEqual([20]);
    tick(tomorrow - NOW);
    expect(await ids()).toContain(20);
    expect((await card(20)).schedule!).toMatchObject({ learningSteps: 0, due: NOW + MIN });
  });

  it("brings a new card answered Good back after 10 minutes, and then it has its days", async () => {
    const { live, tick, card, run } = await moved();
    await live.reviewQueue();
    await live.answerReview(20, 3, 3000);
    expect((await card(20)).schedule!).toMatchObject({ state: 1, due: NOW + 10 * MIN });
    tick(10 * MIN);
    expect((await run([])).cards.map((c) => c.cardId)).toEqual([20]);
    await live.answerReview(20, 3, 3000);
    const { state, due } = (await card(20)).schedule!;
    expect(state).toBe(2);
    expect(due).toBeGreaterThanOrEqual(tomorrow);
    expect(await run([])).toMatchObject({ cards: [], waiting: 0, steps: 0, nextDue: due });
  });

  it.each([
    [1, 1],
    [3, 10],
  ] as const)(
    "brings a failed new card back as often as it needs (retry rated %i: %i minutes)",
    async (retry, minutes) => {
      const { live, tick, at, card, run, ids } = await moved();
      await live.reviewQueue();
      await live.answerReview(20, 1, 3000);
      await live.answerReview(10, 3, 3000);
      // Missed a moment ago: it waits its learning step of one minute.
      expect((await run([20])).nextDue).toBe(at() + MIN);
      tick(MIN);
      expect(await ids([20])).toContain(20);
      await live.answerReview(20, retry, 3000);
      expect((await card(20)).schedule!.due).toBe(at() + minutes * MIN);
      tick(minutes * MIN);
      expect(await ids()).toContain(20);
    },
  );

  it("brings a failed review card back after its relearning step, and again when it is missed", async () => {
    const { live, tick, at, card, run, ids } = await moved();
    tick((await card(10)).schedule!.due - at() + MIN);
    await live.reviewQueue();
    await live.answerReview(10, 1, 3000);
    await live.answerReview(20, 3, 3000);
    for (let miss = 0; miss < 2; miss++) {
      expect((await card(10)).schedule!.due).toBe(at() + 10 * MIN);
      expect((await run([10])).nextDue).toBe(at() + 10 * MIN);
      tick(10 * MIN);
      expect(await ids([10])).toContain(10);
      await live.answerReview(10, 1, 3000);
    }
    await live.answerReview(10, 3, 3000);
    tick(15 * MIN);
    expect((await card(10)).schedule!.due).toBeGreaterThanOrEqual(nextStudyDayStart(at()));
    expect(await ids([10])).not.toContain(10);
  });

  it("puts the card's earlier due time back when a review is undone", async () => {
    const { live, tick, at, card } = await moved();
    tick((await card(10)).schedule!.due - at() + MIN);
    const before = (await card(10)).schedule!;
    const first = await live.answerReview(10, 1, 3000);
    const failed = (await card(10)).schedule!;
    const second = await live.answerReview(10, 3, 3000);
    await live.undoReview(10, second.reviewId);
    expect((await card(10)).schedule).toEqual(failed);
    await live.undoReview(10, first.reviewId);
    expect((await card(10)).schedule).toEqual(before);
  });

  it("a card's first answer counts for its plan item; that its step is open is said apart", async () => {
    const { live, card } = await moved();
    const done = async () => {
      const reviews = (await repo!.nativeReviews("nl")).filter((r) => r.at >= studyDayStart(NOW));
      const refs = reviews.flatMap((r) =>
        reviewRefs({ cardId: r.cardId, key: null, first: false }),
      );
      const facts = {
        items: new Set<string>(),
        keys: new Set<string>(),
        cards: new Set(reviews.map((r) => r.cardId)),
        planRefs: new Set(refs),
        marked: new Set<string>(),
      };
      return isDone(ref.card(20), facts);
    };
    expect(await done()).toBe(false);
    await live.answerReview(20, 1, 3000);
    expect(await done()).toBe(true);
    expect((await card(20)).schedule!.due).toBe(NOW + MIN);
  });

  it("shows on the buttons when each answer brings the card back", async () => {
    const { live, tick, run } = await moved();
    const fresh = (await live.reviewQueue()).cards.find((c) => c.cardId === 20)!;
    // The steps of 1 and 10 minutes, and halfway for Hard.
    expect(fresh.intervals).toEqual({
      1: "1m",
      2: "6m",
      3: "10m",
      4: expect.stringMatching(/d$/),
    });
    await live.answerReview(20, 1, 3000);
    tick(MIN);
    const again = (await run([20])).cards.find((c) => c.cardId === 20)!;
    // A second miss is as the first.
    expect(again.intervals).toMatchObject({ 1: "1m", 3: "10m" });
  });

  it("says 1d for a step that passes 4:00, and minutes for one that ends before it", async () => {
    const { live, tick, at, card } = await moved();
    const due = (await card(10)).schedule!.due;
    tick(nextStudyDayStart(due) - 5 * MIN - at());
    const cards = (await live.reviewQueue()).cards;
    expect(cards.find((c) => c.cardId === 20)!.intervals).toMatchObject({ 1: "1m", 3: "1d" });
    expect(cards.find((c) => c.cardId === 10)!.intervals[1]).toBe("1d");
    tick(-10 * MIN);
    const before = (await live.reviewQueue()).cards;
    expect(before.find((c) => c.cardId === 10)!.intervals[1]).toBe("10m");
  });

  it("writes the next study day with each answer of the app, and not in Anki mode", async () => {
    const { live, evidence, tick, at, card } = await setupBeforeMove();
    const answers = async () =>
      (await repo!.exportEvents()).flatMap(({ event: e }) =>
        e.type === "CardReviewed" ? [e] : [],
      );
    const planned = () => ({ id: 10, since: studyDayStart(at()) });
    expect(await evidence.exercise("huis", "good", 3000, planned())).toBe(false);
    expect(await answers()).toEqual([]);
    await live.moveFromAnki();
    // The reviews that came with the deck are no answers of the app.
    expect(await answers()).toEqual([]);
    tick((await card(10)).schedule!.due - at() + MIN);
    await live.answerReview(20, 1, 3000);
    expect(await evidence.exercise("huis", "good", 3000, planned())).toBe(true);
    const day = nextStudyDayStart(at());
    expect(await answers()).toMatchObject([
      { cardId: 20, notBefore: day },
      { cardId: 10, via: "practice", notBefore: day },
    ]);
  });

  it("a word missed in a reader blank is in its step of 10 minutes", async () => {
    const { evidence, card } = await moved();
    expect(await evidence.cloze("huis", false, false)).toBe(true);
    expect((await card(10)).schedule!).toMatchObject({ state: 3, due: NOW + 10 * MIN });
  });

  it("keeps the same due time after a rebuild and on a device that syncs", async () => {
    const { live, card } = await moved();
    await live.reviewQueue();
    await live.answerReview(20, 3, 3000);
    const stored = (await card(20)).schedule!;
    await repo!.rebuild();
    expect((await card(20)).schedule).toEqual(stored);
    const other = await createRepository(await createNodeDriver(), { deviceId: "e" });
    try {
      await other.importEvents(await repo!.exportEvents());
      expect((await other.nativeCard("nl", 20))!.card.schedule).toEqual(stored);
    } finally {
      await other.close();
    }
  });
});

describe("the start level of someone who brings words (S39)", () => {
  /** The first `n` starter words, known. */
  const know = async (n: number) =>
    repo!.appendAll(
      (await loadStarterWords())
        .filter((w) => w.rank <= n)
        .map((w): AppEvent => ({
          type: "WordStateSet",
          lang: "nl",
          key: starterKey(w),
          state: "known",
        })),
    );
  const answer = (): AppEvent =>
    ({
      type: "ExerciseAnswered",
      lang: "nl",
      key: "huis",
      skill: "recognition",
      kind: "meaning-choice",
      grade: "good",
      correct: true,
      ms: 1000,
      at: NOW,
    }) as AppEvent;
  /** Imports a deck file of one word. */
  const importDeck = async (live: Awaited<ReturnType<typeof setup>>["live"]) => {
    const { token } = await live.openPackage(new File([oneWordDeck()], "words.apkg"));
    await live.importPackage(token, ["Words"]);
  };

  it("a move from Anki decides it, A1 too", async () => {
    const connected = () => defaultProfile("nl", [{ deck: "Dutch" }], "connected");
    const a1 = await setup(connected());
    await a1.live.moveFromAnki();
    expect(a1.profile().starterFrom).toBe(1);
    await repo!.close();
    const a2 = await setup(connected());
    await know(1000);
    await a2.live.moveFromAnki();
    expect(a2.profile()).toMatchObject({ mode: "native", starterFrom: 3 });
  });

  it("an import decides it, and a bigger one again while nothing is answered", async () => {
    const { live, profile } = await setup(defaultProfile("nl", [], "native"));
    await importDeck(live);
    expect(profile().starterFrom).toBe(1);
    await know(1000);
    await importDeck(live);
    expect(profile().starterFrom).toBe(3);
  });

  it("a level said while the words from Anki are read stays", async () => {
    const { profile, saveFoundStart, say } = await setup(
      defaultProfile("nl", [{ deck: "Dutch" }], "connected"),
    );
    const model = repo!.learnerModel.bind(repo!);
    vi.spyOn(repo!, "learnerModel").mockImplementationOnce(async (...a) => {
      const read = await model(...a);
      say({ ...profile(), starterFrom: 2 });
      return read;
    });
    await saveFoundStart();
    expect(profile().starterFrom).toBe(2);
  });

  it("a found level is known as one until the learner says a level", async () => {
    const found = () => localStorage.getItem("vuurtoren.foundLevel");
    markFoundLevel(null);
    const moved = await setup(defaultProfile("nl", [], "native"));
    await importDeck(moved.live);
    expect(found()).toBe("A1");
    await know(1000);
    await importDeck(moved.live);
    expect(found()).toBe("A2");
    // The same level, now said in Settings.
    await moved.live.setStarterFrom(3);
    expect(found()).toBeNull();
    await repo!.close();
    const read = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    await read.saveFoundStart();
    expect(found()).toBe("A1");
    markFoundLevel(null);
  });

  it("an import never lowers the level the learner gave", async () => {
    const own = await setup({ ...defaultProfile("nl", [], "native"), starterFrom: 5 });
    await importDeck(own.live);
    expect(own.profile().starterFrom).toBe(5);
  });

  it("the common words of the first visit leave the found level, a picked one counts", async () => {
    const { live, profile } = await setup(defaultProfile("nl", [], "native"));
    await know(1000);
    await importDeck(live);
    await live.addStarterLevels({ levels: [1], from: 1 });
    expect(profile().starterFrom).toBe(3);
    await live.addStarterLevels({ levels: [1], from: 5 });
    expect(profile().starterFrom).toBe(5);
  });

  it("an import after the first answer leaves the route where it began", async () => {
    for (const starterFrom of [1, undefined]) {
      const { live, profile } = await setup({
        ...defaultProfile("nl", [], "native"),
        ...(starterFrom ? { starterFrom } : {}),
      });
      await know(1000);
      await repo!.append(answer());
      await importDeck(live);
      expect(profile().starterFrom).toBe(1);
      await repo!.close();
    }
    repo = undefined;
  });

  it("a card review counts as an answer too", async () => {
    const { live, profile } = await setup(defaultProfile("nl", [], "native"));
    await importDeck(live);
    await live.answerReview(11, 3, 1000);
    await know(1000);
    await importDeck(live);
    expect(profile().starterFrom).toBe(1);
  });
});

describe("a card answered by an exercise of the day's plan (S9)", () => {
  const START = DAY0 - 30 * DAY;
  const word = (key: string, state: "known" | "learning"): AppEvent => ({
    type: "WordStateSet",
    lang: "nl",
    key,
    state,
  });
  const right = (key: string, kind: string, ...daysAgo: number[]) =>
    daysAgo.map((d) => answered(key, DAY0 - d * DAY, { kind }));
  /** Right at Understand on two study days, so Build is open. */
  const BUILD_OPEN = right("fiets", "cloze-choice", 9, 7);
  const planOf = (...items: ItemRef[]): DayPlan => ({
    day: DAY0,
    dayEnd: DAY0 + DAY,
    stop: "A1",
    minutes: 20,
    pace: 30,
    lessonSize: 10,
    steps: [{ kind: "words", items }],
    spread: 0,
    grammarSaved: 0,
  });
  const FIETS = cards([{ key: "fiets", id: 7, due: DAY0 }]);
  /** A kit with a due card for "fiets" (7), and `items` as the plan of the day. */
  async function kitOf(
    history: AppEvent[] = BUILD_OPEN,
    items: ItemRef[] = [ref.card(7)],
    o: Kit = {},
    held: readonly AppEvent[] = [FIETS],
  ) {
    const kit = await todaySetup({
      starter: [],
      ...o,
      events: [
        { type: "SettingChanged", key: "start:nl", value: START },
        // The other words of the kit's sentences, and other words for the wrong choices.
        ...["wij", "zien", "niet"].map((k) => word(k, "known")),
        ...["aap", "beer", "draak", "ezel"].map((k) => word(k, "learning")),
        ...held,
        ...history,
        ...(o.events ?? []),
      ],
    });
    const plan = planOf(...items);
    await kit.repo.append({
      type: "TodayPlanned",
      lang: "nl",
      day: plan.day,
      dayEnd: plan.dayEnd,
      plan,
    });
    return { ...kit, plan };
  }
  const lesson = async (kit: TodayKit & { plan: DayPlan }, ...refs: ItemRef[]) =>
    (await kit.practice.lessonFromRefs(refs, kit.plan)).filter((e) => !UNGRADED.has(e.kind));
  const cardExercise = async (kit: TodayKit & { plan: DayPlan }, id = 7) =>
    (await lesson(kit, ref.card(id)))[0]!;
  /** The answers given to cards, oldest first. */
  const reviews = async (kit: TodayKit) =>
    (await kit.repo.events()).flatMap(({ event: e }) => (e.type === "CardReviewed" ? [e] : []));
  const ratings = async (kit: TodayKit) => (await reviews(kit)).map((r) => [r.cardId, r.rating]);
  const open = async (kit: TodayKit) =>
    openRung(
      toEloAnswers(await kit.repo.practiceAnswers("nl"), KNOWN_KINDS),
      "fiets",
      await kit.repo.startDay("nl"),
    );

  it("a due card is answered by an exercise for its word at its open rung", async () => {
    const kit = await kitOf();
    const ex = await lesson(kit, ref.card(7));
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ key: "fiets", cardId: 7, askedRung: 2 });
  });

  it("at Understand a card word gets a kind of step 2", async () => {
    expect(await cardExercise(await kitOf([]))).toMatchObject({
      cardId: 7,
      askedRung: 1,
      kind: "cloze-choice",
    });
  });

  it("a right answer grades Good, with a hint too, and does the card's item", async () => {
    const kit = await kitOf();
    const ex = await cardExercise(kit);
    await kit.services.answerExercise(ex, {
      exerciseId: ex.id,
      answer: ex.answer,
      hintsUsed: 1,
      ms: 3000,
    });
    expect(await reviews(kit)).toMatchObject([{ cardId: 7, rating: 3, via: "practice" }]);
    expect((await kit.services.today())!.progress).toMatchObject({ done: 1, finished: true });
    const { due } = (await kit.repo.nativeCard("nl", 7))!.card.schedule!;
    expect(due).toBeGreaterThanOrEqual(nextStudyDayStart(AT_9));
  });

  it("one lesson answer on a card word adds one to the week", async () => {
    const kit = await kitOf();
    // What the weekly chart counts: exercises and reviews.
    const week = async () =>
      (await kit.repo.activity(DAY0)).filter((a) => a.kind === "exercise" || a.kind === "review");
    const before = (await week()).length;
    await answer(kit, await cardExercise(kit));
    expect(await reviews(kit)).toMatchObject([{ cardId: 7, via: "practice" }]);
    expect(await week()).toHaveLength(before + 1);
  });

  it("a miss at a newly opened Build grades Hard and keeps Build open", async () => {
    const kit = await kitOf();
    await answer(kit, await cardExercise(kit), false);
    expect(await reviews(kit)).toMatchObject([{ cardId: 7, rating: 2, via: "practice" }]);
    expect(await open(kit)).toBe(2);
  });

  it("a miss at Understand when Build is open grades Again", async () => {
    const kit = await kitOf();
    const ex = await cardExercise(kit);
    await answer(kit, { ...ex, askedRung: 1, kind: "cloze-choice" }, false);
    expect(await ratings(kit)).toEqual([[7, 1]]);
  });

  describe("a word at Write from one right answer before the start day", () => {
    const wroteOnce = [answered("fiets", START - DAY, { kind: "cloze-typed" })];

    it("missed at Write grades Hard", async () => {
      const kit = await kitOf(wroteOnce);
      const ex = await cardExercise(kit);
      expect(ex.askedRung).toBe(3);
      await answer(kit, ex, false);
      expect(await ratings(kit)).toEqual([[7, 2]]);
    });

    it("missed at Build, where it fell back to, grades Again", async () => {
      const kit = await kitOf(wroteOnce);
      const ex = await cardExercise(kit);
      await answer(kit, { ...ex, askedRung: 2, kind: "scramble" }, false);
      expect(await ratings(kit)).toEqual([[7, 1]]);
    });

    it("missed at Write after 2 right days there grades Again", async () => {
      const kit = await kitOf(right("fiets", "cloze-typed", 9, 7));
      await answer(kit, await cardExercise(kit), false);
      expect(await ratings(kit)).toEqual([[7, 1]]);
    });
  });

  it("a word that is known has passed Understand: a miss there grades Again", async () => {
    const kit = await kitOf([word("fiets", "known")]);
    const ex = await cardExercise(kit);
    expect(ex.askedRung).toBe(2);
    await answer(kit, { ...ex, askedRung: 1, kind: "cloze-choice" }, false);
    expect(await ratings(kit)).toEqual([[7, 1]]);
  });

  it("a word from below the stop, begun at Build, has passed Understand too", async () => {
    for (const [askedRung, rating] of [
      [2, 2],
      [1, 1],
    ] as const) {
      const kit = await kitOf([answered("w1", DAY0 - DAY, { kind: "scramble" })], [], {
        starter: starterList(1, 5),
      });
      const { card } = (await kit.repo.nativeKeyCards("nl", ["w1"], DAY0))[0]!;
      const plan: DayPlan = { ...planOf(ref.card(card.id)), stop: "A2" };
      await kit.repo.append({
        type: "TodayPlanned",
        lang: "nl",
        day: plan.day,
        dayEnd: plan.dayEnd,
        plan,
      });
      const ex = await cardExercise({ ...kit, plan }, card.id);
      expect(ex.askedRung).toBe(2);
      await answer(kit, { ...ex, askedRung }, false);
      expect(await ratings(kit)).toEqual([[card.id, rating]]);
    }
  });

  it("grades a card in its learning steps, and one that was never answered", async () => {
    const kit = await kitOf(BUILD_OPEN, [ref.card(7), ref.card(8)], {}, [
      FIETS,
      cards([{ key: "lamp", id: 8 }]),
    ]);
    // Missed on Review the day before: the card is in its steps.
    kit.clock.set(DAY0 - DAY);
    await kit.services.answerReview(7, 1, 1000);
    expect((await kit.repo.nativeCard("nl", 7))!.card.schedule!.state).toBe(3);
    kit.clock.set(AT_9);
    for (const id of [7, 8]) await answer(kit, await cardExercise(kit, id));
    expect((await ratings(kit)).slice(1)).toEqual([
      [7, 3],
      [8, 3],
    ]);
  });

  it("grades the card of its item, also when the word's other card was answered today", async () => {
    const other = cards([{ key: "fiets", id: 9, noteId: 7000, due: DAY0 }]);
    const kit = await kitOf(BUILD_OPEN, [ref.card(7)], {}, [FIETS, other]);
    const ex = await cardExercise(kit);
    await kit.services.answerReview(9, 3, 1000);
    await answer(kit, ex, false);
    expect(await ratings(kit)).toEqual([
      [9, 3],
      [7, 2],
    ]);
  });

  it("a card without a word, a suspended one and one that is gone have no exercise", async () => {
    const kit = await kitOf([], [], {}, [
      cards([
        { key: null, id: 7, due: DAY0 },
        { key: "lamp", id: 8, due: DAY0, suspended: true },
      ]),
    ]);
    expect(await lesson(kit, ref.card(7), ref.card(8), ref.card(99))).toEqual([]);
  });

  describe("grades the card once", () => {
    it("the come-back, another example and a second try do not grade it again", async () => {
      const kit = await kitOf();
      const ex = await cardExercise(kit);
      await answer(kit, { ...ex, repeat: true });
      expect(await reviews(kit)).toEqual([]);
      await answer(kit, ex, false);
      const back = (await kit.services.comeBack(ex))!;
      const more = await kit.services.anotherExample({
        ...ex,
        kind: "cloze-choice",
        prompt: { ...ex.prompt, sentence: "Een andere zin." },
      });
      expect(more).not.toBeNull();
      for (const e of [back, more!]) expect(e.cardId).toBeUndefined();
      // The next day too, when the card has no answer of the day yet.
      kit.clock.set(AT_9 + DAY);
      for (const e of [back, more!, { ...ex, repeat: true as const }]) await answer(kit, e);
      expect(await ratings(kit)).toEqual([[7, 2]]);
    });

    it("not when it was answered on Review after the lesson began", async () => {
      const kit = await kitOf();
      const ex = await cardExercise(kit);
      await kit.services.answerReview(7, 3, 1000);
      await answer(kit, ex, false);
      expect(await ratings(kit)).toEqual([[7, 3]]);
    });

    it("not when the lesson stayed open overnight and the card was answered on its day", async () => {
      const kit = await kitOf();
      const ex = await cardExercise(kit);
      await kit.services.answerReview(7, 3, 1000);
      kit.clock.set(AT_9 + DAY);
      await answer(kit, ex, false);
      expect(await ratings(kit)).toEqual([[7, 3]]);
    });

    it("not when two answers are saved at the same time", async () => {
      const kit = await kitOf();
      const ex = await cardExercise(kit);
      await Promise.all([answer(kit, ex, false), answer(kit, ex)]);
      expect(await reviews(kit)).toHaveLength(1);
    });
  });

  it("an exercise by choice on a card word grades no card, building included", async () => {
    const kit = await kitOf();
    const ex = (await kit.services.startPractice({ keys: ["fiets"] })).find(
      (e) => !UNGRADED.has(e.kind),
    )!;
    expect(ex).toMatchObject({ key: "fiets" });
    expect(ex.cardId).toBeUndefined();
    const built: Exercise = { ...ex, kind: "scramble" };
    await answer(kit, built);
    await answer(kit, built, false);
    expect(await reviews(kit)).toEqual([]);
  });

  describe("a new word", () => {
    const HUIS = saved(["huis"], 30);
    const newWord = (o: Kit = {}) => kitOf([], [ref.newWord("huis")], o, [HUIS]);

    it("missed the first time starts its card Hard, right starts it Good, once", async () => {
      for (const [correct, rating] of [
        [false, 2],
        [true, 3],
      ] as const) {
        const kit = await newWord();
        const [ex, ...more] = await lesson(kit, ref.newWord("huis"));
        expect(more).toEqual([]);
        await answer(kit, ex!, correct);
        await answer(kit, (await kit.services.comeBack(ex!)) ?? ex!);
        const given = await reviews(kit);
        expect(given).toMatchObject([{ cardId: 30, rating, via: "practice" }]);
        expect(given[0]!.previous).toBeUndefined();
        expect((await kit.services.today())!.progress).toMatchObject({ done: 1, total: 1 });
        // It is no new card any more.
        expect(await kit.repo.nativeFresh("nl")).toEqual([]);
      }
    });

    it("is not started by an exercise outside the plan", async () => {
      const kit = await newWord();
      // Practice needs the other words for its wrong choices.
      const keys = ["huis", "aap", "beer", "draak", "ezel"];
      const ex = (await kit.services.startPractice({ keys })).find(
        (e) => e.key === "huis" && !UNGRADED.has(e.kind),
      );
      expect(ex).toBeDefined();
      await answer(kit, ex!);
      expect(await reviews(kit)).toEqual([]);
    });

    it("is not started twice when it was answered on Review after the lesson began", async () => {
      const kit = await newWord();
      const [ex] = await lesson(kit, ref.newWord("huis"));
      await kit.services.answerReview(30, 3, 1000);
      kit.clock.set(AT_9 + DAY);
      await answer(kit, ex!, false);
      expect(await ratings(kit)).toEqual([[30, 3]]);
    });

    it("without a card has none started", async () => {
      const kit = await kitOf([word("lamp", "learning")], [ref.newWord("lamp")], {}, []);
      const [ex] = await lesson(kit, ref.newWord("lamp"));
      const warn = vi.spyOn(console, "warn");
      await answer(kit, ex!);
      expect(await reviews(kit)).toEqual([]);
      // No card is no failure: the card step did not throw.
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  it("the next day has the card of a new word, not a practice item", async () => {
    const kit = await todaySetup({ starter: starterList(1, 30), events: usedApp() });
    const { exercises } = (await startAny(kit))!;
    const ex = exercises.find((e) => !UNGRADED.has(e.kind))!;
    await answer(kit, ex, false);
    const { cardId } = (await reviews(kit))[0]!;
    kit.clock.set(AT_9 + DAY);
    const refs = (await kit.services.today())!.plan.steps.flatMap((s) => s.items);
    expect(refs).toContain(ref.card(cardId));
    expect(refs.filter((r) => r.startsWith(`x:${ex.key}\u0000`))).toEqual([]);
  });

  it("in Anki mode no card is started", async () => {
    const { evidence } = await setup(defaultProfile("nl", [{ deck: "Dutch" }], "connected"));
    expect(await evidence.introduce("huis", "good")).toBe(false);
  });
});
