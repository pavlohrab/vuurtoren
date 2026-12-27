/**
 * Random days on two devices that write apart and sync now and then: lessons and Review on the day's
 * plan, exercises by choice, marks, "Learn it again" and Undo, while words are made one and the deck
 * comes in from Anki once more, with answers given there or as an older file, and cards go on hold and
 * off it here and in Anki. Whatever the order, no answer is lost or counted twice, both devices end
 * the same (each card's hold, date and memory too), and the day can be finished. `SEEDS` runs
 * more histories, `FROM` starts at another one.
 */
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type Exercise,
  UNGRADED,
  answerCard,
  knownSchedule,
  parseRef,
  sameAnswerId,
  studyDayStart,
} from "@app/core";
import { type AppEvent, type SqlDriver, newInImport } from "@app/db";
import { afterEach, expect, it } from "vitest";
import { firstNewCard } from "./firstNewCard.js";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  MIN,
  type TodayKit,
  answer,
  answerRef,
  answered,
  cards,
  closeAll,
  joinWords,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

/** Picks from a list, the same for the same seed (mulberry32). */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return <X>(list: readonly X[]): X => list[Math.floor(next() * list.length)]!;
}

interface Device {
  kit: TodayKit;
  driver: SqlDriver;
  /** Exercises of the last lesson that were not answered yet; a sync does not close a lesson. */
  open: Exercise[];
  /** The study day it was opened on: an answer on that day has done its card already. */
  day: number;
  /** The new card of each word of that lesson, which the word's first answer starts. */
  fresh: Map<string, number>;
}

const TABLES = {
  native_notes: "id, key, data",
  native_cards: "*",
  native_reviews: "*",
  native_note_moves: "*",
  native_card_moves: "*",
  known_marks: "*",
  today_plans: "*",
  practice_items: "*",
  practice_answers: "*",
  start_days: "*",
  word_rung: "*",
  topic_score: "*",
  study_day: "*",
  last_active: "*",
};
async function tables({ driver }: Device) {
  const out: Record<string, string[]> = {};
  for (const [name, columns] of Object.entries(TABLES))
    out[name] = (await driver.exec(`SELECT ${columns} FROM ${name}`))
      .map((r) => JSON.stringify(r))
      .sort();
  return out;
}

/** The day and Practice as a screen reads them. */
async function screens({ kit }: Device) {
  kit.practice.invalidate();
  // What is due today in Practice is left out: a list of the device, made at its first look.
  const { learned, bySkill, newAvailable, cardWords } = await kit.services.practiceOverview();
  const { weak } = await kit.services.lessonSources!();
  const mistakes = (await kit.services.slips("practice")).mistakes?.keys ?? [];
  return {
    today: await kit.services.today(),
    open: (await kit.today.reviewPlan())?.open,
    practice: { learned, bySkill, newAvailable, cardWords },
    sources: { mistakes, weak },
  };
}

async function start(d: Device) {
  d.open = [...((await d.kit.services.startToday())?.exercises ?? [])];
  d.day = studyDayStart(d.kit.clock.now());
  d.fresh = new Map();
  for (const { key, startsCard } of d.open) {
    const card = startsCard && firstNewCard(await d.kit.repo.nativeKeyCards("nl", [key], d.day));
    if (card) d.fresh.set(key, card.card.id);
  }
}

type Added = Extract<AppEvent, { type: "NativeNotesAdded" }>;

/** The words from Anki as they go on there: `answer` adds one, `file` is the deck as it is now. */
function ankiDeck(words: readonly Added[]) {
  const deck = words.map((e) => ({ ...e, reviews: [...(e.reviews ?? [])] }));
  const files: Added[][] = [structuredClone(deck)];
  return {
    has: deck.length > 0,
    files,
    answer(e: number, at: number, rating: 1 | 3) {
      const event = deck[e % deck.length]!;
      const card = event.cards[0]!;
      const was: CardSchedule | undefined = card.schedule;
      // In time order, as a person answers.
      const time = Math.max(at, (was?.lastReview ?? 0) + MIN);
      const schedule = answerCard(was, rating, time, {
        options: DEFAULT_DECK_OPTIONS,
        params: DEFAULT_FSRS_PARAMS,
        fuzz: false,
      });
      event.cards = [{ ...card, schedule }];
      event.reviews.push({
        cardId: card.id,
        at: time,
        rating,
        kind: was ? "review" : "learn",
        durationMs: 1000,
      });
    },
    /** Put a card on hold there, or take it off. */
    hold(e: number) {
      const event = deck[e % deck.length]!;
      const { suspended, ...card } = event.cards[0]!;
      event.cards = [{ ...card, ...(suspended ? {} : { suspended: true }) }];
    },
    export: () => void files.push(structuredClone(deck)),
  };
}

/** The card of an exercise, where it is now. */
async function cardOf({ kit: { repo }, fresh }: Device, ex: Exercise) {
  const id = ex.cardId ?? (ex.startsCard ? fresh.get(ex.key) : undefined);
  return id === undefined ? null : repo.nativeCard("nl", await repo.nativeCardNow("nl", id));
}

/** The meaning of the exercise's word gets its name, as a word from Anki does when it comes in. */
async function nameIt(d: Device, ex: Exercise) {
  const v = await cardOf(d, ex);
  if (!v?.note.key || v.note.key.includes("~")) return;
  await d.kit.repo.append({
    type: "NativeNotesConverted",
    lang: "nl",
    notetypes: [],
    decks: [],
    notes: [{ ...v.note, key: `${v.note.key}~race` }],
    cards: [],
  });
}

/**
 * One exercise answered: a planned card has its answer of the lesson's day after it, and only one.
 * So has the card of a new word, or the one that card went into, unless the word was started since.
 */
async function answerOne(d: Device, ex: Exercise, right: boolean) {
  const { repo } = d.kit;
  const day = d.day;
  const card = async () => (await cardOf(d, ex))?.card;
  const before = await card();
  const starts = ex.startsCard ? d.fresh.get(ex.key) : undefined;
  const word = starts === undefined ? undefined : (await cardOf(d, ex))?.note.key;
  const started =
    word !== undefined &&
    ((before?.id === starts && before?.schedule !== undefined) ||
      (await repo.nativeKeyCards("nl", [word], day)).some((c) => c.answeredToday));
  const count = (await repo.nativeReviews("nl")).length;
  await answer(d.kit, ex, right);
  const added = (await repo.nativeReviews("nl")).length - count;
  expect(added).toBeLessThanOrEqual(1);
  if (ex.repeat || (ex.cardId === undefined && !ex.startsCard)) expect(added).toBe(0);
  if (!before || ex.repeat) return;
  // Put on hold since the lesson was made: the answer is the word's, and the card is left alone.
  if (started || before.suspended) return expect(added).toBe(0);
  expect(added).toBe((before.schedule?.lastReview ?? 0) >= day ? 0 : 1);
  expect((await card())!.schedule!.lastReview).toBeGreaterThanOrEqual(day);
}

const SEEDS = Number(process.env["SEEDS"] ?? 12);
const FROM = Number(process.env["FROM"] ?? 1);

it.each(Array.from({ length: SEEDS }, (_, i) => FROM + i))(
  "history %i: nothing lost, doubled or different",
  async (seed) => {
    const pick = random(seed);
    const words = ["fiets", "fietsen", "fietsje", "fiets", "hond", "kat"].map((key, i) => ({
      key,
      id: i + 1,
      position: pick([i + 1, -(i + 1)]),
      ...pick([
        { due: DAY0 - pick([HOUR, DAY, 2 * DAY]) + i * MIN },
        { due: DAY0 - pick([HOUR, DAY, 2 * DAY]) + i * MIN },
        { due: DAY0 + 20 * DAY, lastReview: DAY0 - 5 * DAY },
        {},
      ]),
    }));
    const wordEvents = words.map(
      (w) => cards([w], { origin: pick(["vuurtoren", "apkg"]) }) as Added,
    );
    const anki = ankiDeck(wordEvents.filter((e) => e.origin === "apkg"));
    const brought: CardReview[] = [];
    const events = [
      ...usedApp(),
      ...wordEvents,
      ...["fiets", "fietsen", "fietsje", "vis"].flatMap((key) => [
        { type: "WordStateSet" as const, lang: "nl", key, state: "learning" as const },
        ...(pick([true, false])
          ? [
              answered(key, DAY0 - 3 * DAY, {
                due: pick([DAY0 - HOUR, DAY0 + DAY + HOUR]),
                skill: pick(["recall", "recognition"]),
                correct: pick([true, false]),
              }),
            ]
          : []),
      ]),
    ];
    const setup = async (deviceId: string, more: object): Promise<Device> => {
      let driver!: SqlDriver;
      const kit = await todaySetup({ starter: [], deviceId, driver: (d) => (driver = d), ...more });
      return { kit, driver, open: [], day: DAY0, fresh: new Map() };
    };
    const phone = await setup("d", { events });
    const laptop = await setup("e", {});
    const both = [phone, laptop];
    await sync(phone.kit, laptop.kit);
    let at = AT_9;
    const tick = (ms = MIN) => {
      at += ms;
      for (const d of both) d.kit.clock.set(at);
    };
    for (let step = 0; step < 24; step++) {
      tick();
      const d = pick(both);
      const { repo, services } = d.kit;
      const card = pick((await repo.nativeCollection("nl", [])).cards);
      switch (
        pick([
          "lesson",
          "exercise",
          "exercise",
          "exercise",
          "merge",
          "merge",
          "sync",
          "sync",
          "choice",
          "review",
          "mark",
          "undo",
          "rebuild",
          "day",
          "import",
          "import",
          "import",
          "relearn",
          "hold",
        ])
      ) {
        case "lesson":
          await start(d);
          break;
        case "exercise": {
          if (!d.open.length) await start(d);
          const ex = d.open.shift();
          if (!ex || UNGRADED.has(ex.kind)) break;
          if (pick([true, false, false, false])) await nameIt(d, ex);
          const right = pick([true, true, false]);
          await answerOne(d, ex, right);
          const again = right ? null : await services.comeBack!(ex);
          if (again) await answerOne(d, again, true);
          break;
        }
        case "merge": {
          const keys = [...new Set((await repo.nativeWordNotes("nl")).map((n) => n.note.key!))];
          const names = pick([true, false]) ? [pick(keys), pick(keys)] : ["fiets", "fietsen"];
          const held = (await repo.nativeWordNotes("nl")).filter((n) =>
            names.includes(n.note.key!),
          );
          if (held.length < 2) break;
          await joinWords(repo, ...names);
          break;
        }
        case "sync":
          await sync(phone.kit, laptop.kit);
          break;
        case "choice": {
          const keys = [pick(["fiets", "fietsen", "fietsje", "vis"]), "fiets"];
          const lesson = await services.startPractice({ keys, size: 5 });
          const ex = lesson.find((e) => !UNGRADED.has(e.kind));
          if (ex) await answerOne(d, ex, pick([true, false]));
          break;
        }
        case "review": {
          const shown = (await services.reviewQueue()).cards[0];
          if (shown) await services.answerReview(shown.cardId, pick([1, 3]), 1000);
          break;
        }
        case "mark": {
          const schedule = knownSchedule(card!.schedule, at, () => 0.5);
          await repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            reason: "known",
            notSooner: true,
            changes: [{ cardId: card!.id, schedule, suspended: false }],
          });
          break;
        }
        case "undo": {
          const last = await repo.nativeLastReview("nl");
          if (last) await services.undoReview(last.cardId, last.reviewId);
          break;
        }
        case "import": {
          if (!anki.has) break;
          // Up to two answers in Anki, of just now or of the days before.
          for (const back of pick([[], [0], [DAY], [2 * DAY, 0]] as number[][])) {
            const which = pick([0, 1, 2, 3, 4, 5]);
            // A second of its own: every other answer is on the minute.
            anki.answer(which, at - back - 40_000 + which * 1000 + step * 7, pick([1, 3, 3]));
          }
          if (pick([true, false, false])) anki.hold(pick([0, 1, 2, 3, 4, 5]));
          anki.export();
          const file = pick([true, true, false]) ? anki.files.at(-1)! : pick(anki.files);
          const whole = pick([false, false, true]);
          const add = whole ? file : await newInImport(repo, "nl", file);
          if (add.length) await repo.appendAll(add);
          // As in the app, an import ends with one note for each word.
          const named = (await repo.nativeWordNotes("nl")).map((n) => n.note.key!);
          for (const key of new Set(named.filter((k, i) => named.indexOf(k) !== i)))
            await joinWords(repo, key);
          brought.push(...file.flatMap((e) => e.reviews ?? []));
          // At once the same file has nothing new. In a whole file a hold alone is not taken.
          if (!whole) expect(await newInImport(repo, "nl", file)).toEqual([]);
          break;
        }
        case "hold":
          // The English to Dutch setting, or "Learn next", which takes a card off hold.
          await repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            ...(pick([true, false])
              ? { reason: "reverse", changes: [{ cardId: card!.id, suspended: true }] }
              : {
                  reason: "first",
                  changes: [{ cardId: card!.id, position: -at, suspended: false }],
                }),
          });
          break;
        case "relearn":
          await repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            reason: "undo",
            again: true,
            changes: [{ cardId: card!.id, schedule: null, suspended: false }],
          });
          break;
        case "rebuild":
          await repo.rebuild();
          break;
        case "day":
          if (pick([true, false, false])) tick(DAY);
          break;
      }
    }

    await sync(phone.kit, laptop.kit);
    expect(await tables(laptop)).toEqual(await tables(phone));
    // Each answer that was given and not taken back is there once.
    const log = (await phone.kit.repo.events()).map((e) => ({ id: e.id, ...e.event }));
    const undone = new Set(log.flatMap((e) => (e.type === "CardReviewUndone" ? [e.reviewId] : [])));
    const given = log.flatMap((e) =>
      e.type === "CardReviewed" && !undone.has(e.id) ? [sameAnswerId(e)] : [],
    );
    const kept = (await phone.kit.repo.nativeReviews("nl")).map(sameAnswerId);
    const wanted = new Set([...given, ...brought.map(sameAnswerId)]);
    expect(kept.sort()).toEqual([...wanted].sort());
    expect((await phone.kit.repo.practiceAnswers("nl")).length).toBe(
      log.filter((e) => e.type === "ExerciseAnswered").length,
    );

    // A day with a plan on both, then what the screens show.
    for (const d of both) await d.kit.services.today();
    await sync(phone.kit, laptop.kit);
    for (const d of both) await d.kit.services.today();
    await sync(phone.kit, laptop.kit);
    const shown = await screens(phone);
    expect(await screens(laptop)).toEqual(shown);
    const moved = await phone.kit.repo.nativeWordsNow("nl");
    const carded = new Set((await phone.kit.repo.nativeCardFacts("nl")).map((c) => c.key));
    for (const { kit } of both) {
      const { tomorrow } = await kit.services.lessonSources!();
      const mistakes = (await kit.services.slips("practice")).mistakes?.keys ?? [];
      for (const key of [...mistakes, ...tomorrow]) expect(moved.has(key)).toBe(false);
      for (const key of tomorrow) expect(carded.has(key)).toBe(false);
      const due = await kit.services.startPractice({ dueOnly: true, size: 20 });
      for (const e of due) expect(carded.has(e.key) || moved.has(e.key)).toBe(false);
    }

    // The rest of the day, on the two in turn: no item and no word comes twice.
    const did: string[] = [];
    const facts = new Map(
      (await phone.kit.repo.nativeCollection("nl", [])).cards.map((c) => [c.id, c.noteId]),
    );
    const keyOf = new Map(
      (await phone.kit.repo.nativeWordNotes("nl")).map((n) => [n.note.id, n.note.key!]),
    );
    for (let i = 0; i < 40; i++) {
      const { kit } = both[i % 2]!;
      const [next] = (await kit.today.reviewPlan())!.open;
      if (!next) break;
      const p = parseRef(next);
      // A place that no word has a sentence for leaves the day when the lesson opens.
      if (p.type === "s" && (await kit.services.startToday()) === null) {
        expect((await kit.today.reviewPlan())!.open).not.toContain(next);
        expect(kit.today.notAskedOn(studyDayStart(kit.clock.now()))).toContain(next);
        continue;
      }
      const name = p.type === "c" ? `card ${keyOf.get(facts.get(p.cardId)!)}` : next;
      expect(did).not.toContain(name);
      did.push(name);
      tick();
      await answerRef(kit, next);
      await sync(phone.kit, laptop.kit);
    }
    expect((await phone.kit.services.today())!.progress).toMatchObject({ left: 0, finished: true });
    expect(await tables(laptop)).toEqual(await tables(phone));
    const end = await tables(phone);
    for (const d of both) {
      await d.kit.repo.rebuild();
      expect(await tables(d)).toEqual(end);
    }
  },
);
