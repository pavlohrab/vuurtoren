/**
 * Anki words imported a second time: the answers given in Anki since then come along, and nothing
 * newer in Vuurtoren is lost.
 */
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNotetype,
  answerCard,
  knownSchedule,
  replayReviews,
  sameAnswerId,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { compareHlc } from "./ids.js";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { newInImport } from "./second-import.js";
import type { AppEvent, SqlDriver } from "./types.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 12);
const CTX = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
type Added = Extract<AppEvent, { type: "NativeNotesAdded" }>;

const WORD: NativeNotetype = {
  id: "anki:1",
  name: "Basic",
  kind: "standard",
  fields: ["Word", "Gloss"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Gloss}}" }],
  css: "",
  vocab: { word: "Word", gloss: "Gloss" },
};

/** An answer in Anki, `day` days after T0: Good, or another button, or a change by hand (0). */
type Given = number | [day: number, rating: 0 | 1 | 2 | 3 | 4, kind?: CardReview["kind"]];

/** One card of a file, with its answers in Anki and the due date Anki gave it. */
interface InAnki {
  id: number;
  answers: Given[];
  /** Days after T0. */
  due?: number;
  /** Anki did not have the card's history: an interval of this many days, and no answers. */
  bare?: number;
  key?: string;
  /** Made new again in Anki after its answers. */
  forgotten?: boolean;
  /** On hold in Anki. */
  hold?: boolean;
}

function file(...cards: InAnki[]): Added {
  const reviews = new Map(
    cards.map((c) => [
      c.id,
      c.answers.map((a, i): CardReview => {
        const [day, rating, kind] = typeof a === "number" ? [a, 3 as const] : a;
        return {
          cardId: c.id * 10,
          at: T0 + day * DAY + c.id * 1000,
          rating,
          kind: kind ?? (rating === 0 ? "manual" : i ? "review" : "learn"),
          durationMs: 1000,
        };
      }),
    ]),
  );
  const scheduleOf = (c: InAnki): CardSchedule | undefined => {
    if (c.forgotten) return undefined;
    const s = replayReviews(reviews.get(c.id)!, CTX);
    if (c.bare !== undefined)
      return {
        ...knownSchedule(undefined, T0 - 20 * DAY, () => 0),
        stability: c.bare,
        scheduledDays: c.bare,
        due: T0 - 20 * DAY + c.bare * DAY,
      };
    return s && { ...s, ...(c.due === undefined ? {} : { due: T0 + c.due * DAY, state: 2 }) };
  };
  return {
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "anki",
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: cards.map((c) => ({
      id: c.id,
      notetypeId: WORD.id,
      fields: [c.key ?? `w${c.id}`, ""],
      tags: [],
      key: c.key ?? `w${c.id}`,
    })),
    cards: cards.map((c) => {
      const schedule = scheduleOf(c);
      return {
        id: c.id * 10,
        noteId: c.id,
        ord: 0,
        deck: "Dutch",
        position: 0,
        ...(schedule ? { schedule } : {}),
        ...(c.hold ? { suspended: true } : {}),
      };
    }),
    reviews: [...reviews.values()].flat(),
  };
}

let clock = T0;
interface Device {
  repo: VuurtorenRepository;
  driver: SqlDriver;
}
async function device(id = "a"): Promise<Device> {
  const driver = await createNodeDriver();
  return { driver, repo: await createRepository(driver, { deviceId: id, now: () => clock++ }) };
}
/** As the app imports a file: only what is not here yet is written. */
async function bring({ repo }: Device, f: Added) {
  const events = await newInImport(repo, "nl", [f]);
  await repo.appendAll(events);
  return events;
}
async function sync(a: Device, b: Device) {
  const [ofA, ofB] = [await a.repo.exportEvents(), await b.repo.exportEvents()];
  await a.repo.importEvents(ofB.filter((e) => e.deviceId !== a.repo.deviceId));
  await b.repo.importEvents(ofA.filter((e) => e.deviceId !== b.repo.deviceId));
}
const scheduleOf = async ({ repo }: Device, card = 200) =>
  (await repo.nativeCard("nl", card))?.card.schedule;
const reviewsOf = async ({ repo }: Device, card = 200) => repo.nativeCardReviews("nl", [card]);

/** An answer on the review screen, `day` days after T0. */
async function answer(d: Device, day: number, rating: 1 | 3 = 3, cardId = 200) {
  const previous = await scheduleOf(d, cardId);
  const at = T0 + day * DAY;
  clock = Math.max(clock, at);
  return d.repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId,
    rating,
    at,
    durationMs: 1000,
    schedule: answerCard(previous, rating, at, CTX),
    ...(previous ? { previous } : {}),
  });
}
const undo = (d: Device, reviewId: string, cardId = 200) =>
  d.repo.append({ type: "CardReviewUndone", lang: "nl", cardId, reviewId });
const again = (d: Device, day: number) => {
  clock = Math.max(clock, T0 + day * DAY);
  return d.repo.append({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "undo",
    again: true,
    changes: [{ cardId: 200, schedule: null, suspended: false }],
  });
};
async function known(d: Device, day: number) {
  clock = Math.max(clock, T0 + day * DAY);
  const schedule = knownSchedule(await scheduleOf(d), T0 + day * DAY, () => 0.5);
  await d.repo.append({
    type: "NativeCardsChanged",
    lang: "nl",
    reason: "known",
    notSooner: true,
    changes: [{ cardId: 200, schedule, suspended: false }],
  });
  return schedule;
}
async function tables({ driver }: Device) {
  const all = (sql: string) => driver.exec(sql);
  return {
    notes: await all("SELECT id, key, data FROM native_notes ORDER BY id"),
    cards: await all("SELECT * FROM native_cards ORDER BY id"),
    reviews: await all("SELECT * FROM native_reviews ORDER BY at, card_id, id"),
    moves: await all("SELECT * FROM native_card_moves ORDER BY card"),
  };
}
/** What one device made of these steps; a rebuild gives the same. */
async function one(steps: (d: Device) => Promise<unknown>): Promise<Device> {
  clock = T0;
  const d = await device();
  await steps(d);
  const got = await tables(d);
  await d.repo.rebuild();
  expect(await tables(d)).toEqual(got);
  return d;
}

/** Six answers, the last ten days before T0. */
const PAST = [-60, -58, -50, -40, -25, -10];
const FIRST = file({ id: 20, answers: PAST, due: 5 });
const LATER = file({ id: 20, answers: [...PAST, 6, 30], due: 90 });

describe("a second import of a card that is here", () => {
  it("brings the answers given in Anki since, and Anki's date", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      expect(await reviewsOf(x)).toHaveLength(6);
      const events = await bring(x, LATER);
      expect(events.map((e) => e.type)).toEqual(["NativeReviewsAdded"]);
    });
    expect((await reviewsOf(d)).map((r) => r.at)).toEqual(LATER.reviews!.map((r) => r.at));
    expect(await scheduleOf(d)).toEqual(LATER.cards[0]!.schedule);
  });

  it("two answers in one second, both Good, do not stop it", async () => {
    // Good pressed twice on the last card of a session: Anki keeps both answers.
    const twice = (...later: number[]) => {
      const f = file({ id: 20, answers: [-10, [-10, 3, "learn"], ...later] });
      f.reviews![1]!.at += 400;
      return f;
    };
    const d = await one(async (x) => {
      await bring(x, twice());
      expect(await reviewsOf(x)).toHaveLength(2);
      await bring(x, twice(6));
    });
    expect((await reviewsOf(d)).map((r) => r.at)).toEqual(twice(6).reviews!.map((r) => r.at));
    expect(await scheduleOf(d)).toEqual(twice(6).cards[0]!.schedule);

    // Two devices that each import the file for the first time, the second one later.
    const [a, b] = [await device("a"), await device("b")];
    await bring(a, twice());
    await bring(b, twice(6));
    const ofA = await a.repo.exportEvents();
    expect((await a.repo.importEvents(await b.repo.exportEvents())).failed).toEqual([]);
    expect((await b.repo.importEvents(ofA)).failed).toEqual([]);
    for (const x of [a, b]) expect(await reviewsOf(x)).toHaveLength(3);
  });

  it("also when the event holds the whole file, as 0.4.9 writes it", async () => {
    const d = await one(async (x) => {
      await x.repo.append(FIRST);
      await x.repo.append(LATER);
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    expect(await scheduleOf(d)).toEqual(LATER.cards[0]!.schedule);
  });

  it("Anki's memory holds when Anki does not have the start of the history", async () => {
    // Only "review" answers: their replay alone gives another memory (88 days, not 10).
    const part = (days: number[], stability: number, due: number) => {
      const f = file({ id: 20, answers: days.map((day): Given => [day, 3, "review"]), due });
      f.cards[0]!.schedule = { ...f.cards[0]!.schedule!, stability };
      return f;
    };
    const later = part([-40, -10, 6], 10, 16);
    const d = await one(async (x) => {
      await bring(x, part([-40, -10], 8, 5));
      await bring(x, later);
    });
    expect(await scheduleOf(d)).toEqual(later.cards[0]!.schedule);
  });

  it("a card that was new here gets its answers", async () => {
    const d = await one(async (x) => {
      await bring(x, file({ id: 20, answers: [] }));
      await bring(x, LATER);
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    expect(await scheduleOf(d)).toEqual(LATER.cards[0]!.schedule);
  });

  it("the same file twice and an older file write nothing", async () => {
    await one(async (x) => {
      await bring(x, LATER);
      await answer(x, 31);
      const before = await tables(x);
      for (const f of [LATER, FIRST]) expect(await bring(x, f)).toEqual([]);
      // Nor when another device wrote the whole file.
      for (const f of [LATER, FIRST]) await x.repo.append(f);
      expect(await tables(x)).toEqual(before);
    });
  });

  it("new words come in beside them, with their note type and deck", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      const events = await bring(
        x,
        file({ id: 20, answers: [...PAST, 6], due: 40 }, { id: 21, answers: [2, 5] }),
      );
      const added = events.find((e) => e.type === "NativeNotesAdded")!;
      expect(added).toMatchObject({ notes: [{ id: 21 }], cards: [{ id: 210 }] });
      expect(added).toMatchObject({ notetypes: [WORD], decks: [{ name: "Dutch" }] });
    });
    expect(await reviewsOf(d)).toHaveLength(7);
    expect(await reviewsOf(d, 210)).toHaveLength(2);
  });

  it("a due date changed by hand in Anki, without an answer, brings nothing", async () => {
    await one(async (x) => {
      await bring(x, FIRST);
      expect(await bring(x, file({ id: 20, answers: [...PAST, [2, 0]], due: 1 }))).toEqual([]);
    });
  });

  it("a card made new again in Anki keeps its date here, and gets the answers", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await bring(x, file({ id: 20, answers: [...PAST, 6, [7, 0]], forgotten: true }));
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    expect(await scheduleOf(d)).toEqual(FIRST.cards[0]!.schedule);
  });

  it("a card learned once more in Anki after that starts from there", async () => {
    const anew = file({ id: 20, answers: [...PAST, [6, 0], [8, 3, "learn"], 12], due: 20 });
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await bring(x, anew);
    });
    expect(await scheduleOf(d)).toEqual(anew.cards[0]!.schedule);
    expect((await reviewsOf(d)).find((r) => r.at === anew.reviews![7]!.at)!.kind).toBe("learn");
  });
});

describe("with answers in Vuurtoren too", () => {
  const memory = (s: CardSchedule | undefined) => [s!.stability, s!.difficulty, s!.reps];

  it("the card answered last gives the date, and the memory comes from all answers", async () => {
    for (const [here, due] of [
      [10, T0 + 90 * DAY],
      [35, null],
    ] as const) {
      let mine: CardSchedule;
      const d = await one(async (x) => {
        await bring(x, FIRST);
        await answer(x, here, 1);
        mine = (await scheduleOf(x))!;
        await bring(x, LATER);
      });
      const all = await reviewsOf(d);
      expect(all).toHaveLength(9);
      const got = await scheduleOf(d);
      expect(got!.due).toBe(due ?? mine!.due);
      expect(memory(got)).toEqual(memory(replayReviews(all, CTX)));
    }
  });

  it("an answer that is in the file and here already counts once", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await answer(x, 6);
      const copy = structuredClone(LATER);
      copy.reviews![6]!.at = T0 + 6 * DAY + 400;
      await bring(x, copy);
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    expect(new Set((await reviewsOf(d)).map(sameAnswerId)).size).toBe(8);
    const { driver } = d;
    const own = await driver.exec("SELECT at FROM native_reviews WHERE source = 'vuurtoren'");
    expect(own.map((r) => r["at"])).toEqual([T0 + 6 * DAY]);
  });
});

describe("a card the learner changed in Vuurtoren", () => {
  it.each([
    ["newer than the answers in Anki", 40],
    ["older than they are", 3],
  ])("'I know it', %s", async (_, day) => {
    let mark: CardSchedule;
    const d = await one(async (x) => {
      await bring(x, FIRST);
      mark = await known(x, day);
      await bring(x, LATER);
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    const got = (await scheduleOf(d))!;
    if (day === 40) {
      expect(got.due).toBe(Math.max(mark!.due, LATER.cards[0]!.schedule!.due));
      expect(got.lastReview).toBe(mark!.lastReview);
      expect(got.stability).toBeGreaterThanOrEqual(mark!.stability);
    } else expect(got.due).toBe(T0 + 90 * DAY);
  });

  it("'Learn it again' holds against older answers, which are still kept", async () => {
    for (const first of [FIRST, file({ id: 20, answers: [] })]) {
      const d = await one(async (x) => {
        await bring(x, first);
        await again(x, 40);
        await bring(x, LATER);
      });
      expect(await reviewsOf(d)).toHaveLength(8);
      expect(await scheduleOf(d)).toBeUndefined();
    }
  });

  it("answers in Anki after it start the card, without what came before", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await again(x, 20);
      await bring(x, LATER);
    });
    const all = await reviewsOf(d);
    expect(all).toHaveLength(8);
    expect(await scheduleOf(d)).toEqual(replayReviews(all.slice(-1), CTX));
  });

  it("a miss in Anki after it counts, also when the newest answer was given here", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await again(x, 2);
      await answer(x, 12);
      await bring(x, file({ id: 20, answers: [...PAST, [6, 1], [8, 1]], due: 9 }));
    });
    const since = (await reviewsOf(d)).slice(-3);
    const { stability, reps } = replayReviews(since, CTX)!;
    expect(await scheduleOf(d)).toMatchObject({ stability, reps });
  });

  it("nor do they come back after a new answer here", async () => {
    let mine: CardSchedule;
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await again(x, 20);
      await answer(x, 32);
      mine = (await scheduleOf(x))!;
      await bring(x, LATER);
    });
    const got = (await scheduleOf(d))!;
    expect(got.due).toBe(mine!.due);
    expect(got.reps).toBe(2);
  });

  it("the Undo of 'I know it' on a card never answered is no 'Learn it again'", async () => {
    const d = await one(async (x) => {
      await bring(x, file({ id: 20, answers: [] }));
      await known(x, 40);
      await x.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: [{ cardId: 200, schedule: null, suspended: false }],
      });
      await bring(x, LATER);
    });
    expect(await scheduleOf(d)).toEqual(LATER.cards[0]!.schedule);
  });

  it("a card on hold stays on hold", async () => {
    const d = await one(async (x) => {
      await bring(x, FIRST);
      await x.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "reverse",
        changes: [{ cardId: 200, suspended: true }],
      });
      await bring(x, LATER);
    });
    expect((await d.repo.nativeCard("nl", 200))!.card.suspended).toBe(true);
  });

  it("a card taken out does not come back with answers of another device", async () => {
    for (const removeFirst of [true, false]) {
      clock = T0;
      const [a, b] = [await device("a"), await device("b")];
      await bring(a, FIRST);
      await sync(a, b);
      const remove = () => a.repo.append({ type: "NativeNotesRemoved", lang: "nl", noteIds: [20] });
      if (removeFirst) await remove();
      await bring(b, LATER);
      if (!removeFirst) await remove();
      await sync(a, b);
      for (const d of [a, b]) {
        expect(await scheduleOf(d)).toBeUndefined();
        expect(await reviewsOf(d)).toEqual([]);
      }
    }
  });
});

describe("a card that went into another one", () => {
  /** Cards 200 and 300 hold one word; 300 goes into 200. */
  const TWO = [
    { id: 20, answers: PAST, due: 5, key: "kat" },
    { id: 30, answers: [-9, -5], due: 3, key: "kat" },
  ];
  const merge = async ({ repo }: Device) => {
    const at = async (id: number) => (await repo.nativeCard("nl", id))!.card.schedule!;
    const before = [await at(200), await at(300)].map((s) => ({
      lastReview: s.lastReview,
      due: s.due,
      stability: 0,
    }));
    // The stability is another one, so the schedule is worked out here.
    await repo.append({
      type: "NativeCardsMerged",
      lang: "nl",
      merges: [
        {
          keep: 20,
          from: [30],
          fill: {},
          more: {},
          cards: [{ card: 200, from: [300], before, schedule: null, suspended: false }],
          moves: [],
        },
      ],
    });
  };

  it("brings the new answers of both to the one that stayed", async () => {
    const d = await one(async (x) => {
      await bring(x, file(...TWO));
      await merge(x);
      expect(await bring(x, file(...TWO))).toEqual([]);
      const events = await bring(
        x,
        file(
          { ...TWO[0]!, answers: [...PAST, 6], due: 50 },
          { ...TWO[1]!, answers: [-9, -5, 8], due: 21 },
        ),
      );
      expect(events.map((e) => e.type)).toEqual(["NativeReviewsAdded"]);
    });
    expect(await d.repo.nativeCard("nl", 300)).toBeNull();
    const all = await reviewsOf(d);
    expect(all).toHaveLength(10);
    const got = (await scheduleOf(d))!;
    expect(got.due).toBe(T0 + 21 * DAY);
    expect(got.stability).toBe(replayReviews(all, CTX)!.stability);
  });

  it("the import first and the merge after it give the same memory", async () => {
    const later = file({ ...TWO[0]!, answers: [...PAST, 6], due: 50 }, TWO[1]!);
    const [first, second] = [
      await one(async (x) => {
        await bring(x, file(...TWO));
        await bring(x, later);
        await merge(x);
      }),
      await one(async (x) => {
        await bring(x, file(...TWO));
        await merge(x);
        await bring(x, later);
      }),
    ];
    expect(await scheduleOf(second)).toEqual(await scheduleOf(first));
    expect(await reviewsOf(second)).toEqual(await reviewsOf(first));
  });
});

describe("a card on hold", () => {
  const at = (answers: Given[], hold: boolean, due = 90) =>
    file({ id: 20, answers: [...PAST, ...answers], due, hold });
  const onHold = async ({ repo }: Device, card = 200) =>
    (await repo.nativeCard("nl", card))!.card.suspended === true;
  const change = (d: Device, day: number, reason: "reverse" | "first", suspended: boolean) => {
    clock = Math.max(clock, T0 + day * DAY);
    return d.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason,
      changes: [{ cardId: 200, suspended, ...(reason === "first" ? { position: -1 } : {}) }],
    });
  };

  it.each([
    ["put on hold in Anki since, with answers", at([], false), at([6], true), true],
    ["taken off hold there, with answers", at([], true), at([6, 30], false), false],
    ["put on hold there, without an answer", at([], false), at([], true), true],
    ["taken off hold there, without an answer", at([], true), at([], false), false],
    [
      "a new card put on hold",
      file({ id: 20, answers: [] }),
      file({ id: 20, answers: [], hold: true }),
      true,
    ],
  ])("%s: it is here too", async (_, first, second, hold) => {
    const d = await one(async (x) => {
      await bring(x, first);
      expect((await bring(x, second)).map((e) => e.type)).toEqual(["NativeReviewsAdded"]);
      expect(await bring(x, second)).toEqual([]);
    });
    expect(await onHold(d)).toBe(hold);
    expect(await scheduleOf(d)).toEqual(second.cards[0]!.schedule);
  });

  it("the whole file, as 0.4.9 writes it, does the same", async () => {
    const d = await one(async (x) => {
      await x.repo.append(at([], true));
      await x.repo.append(at([6], false));
    });
    expect(await onHold(d)).toBe(false);
  });

  /** 300 new cards, none studied. */
  const newCards = (hold: boolean) =>
    file(...Array.from({ length: 300 }, (_, i) => ({ id: 20 + i, answers: [], hold })));

  it("a file without any schedule or hold says nothing about holds", async () => {
    // As Anki writes a file without scheduling: every card new, none on hold.
    const words = (hold: boolean): Added => ({ ...newCards(hold), origin: "apkg" });
    const d = await one(async (x) => {
      await bring(x, words(true));
      expect(await bring(x, words(false))).toEqual([]);
    });
    expect((await tables(d)).cards.filter((c) => c["suspended"] === 1)).toHaveLength(300);
  });

  it("over the connection to Anki, every card released and none studied is released", async () => {
    const d = await one(async (x) => {
      await bring(x, newCards(true));
      await bring(x, newCards(false));
    });
    expect((await tables(d)).cards.filter((c) => c["suspended"] === 1)).toHaveLength(0);
  });

  it("the English to Dutch setting off and on does not count as a change of the card", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      await change(x, 3, "reverse", true);
      await change(x, 4, "reverse", false);
      await bring(x, at([6], true));
    });
    expect(await onHold(d)).toBe(true);
  });

  it("taken off hold here, then the setting off and on: the card comes back", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], true));
      await change(x, 2, "first", false);
      await change(x, 3, "reverse", true);
      await change(x, 4, "reverse", false);
    });
    expect(await onHold(d)).toBe(false);
  });

  it.each([
    ["answered in Anki after it: Anki's hold", 3, false],
    ["answered in Anki before it: the card stays", 40, true],
  ])("'I know it' and its Undo, %s", async (_, day, hold) => {
    const d = await one(async (x) => {
      await bring(x, at([], true));
      clock = T0 + day * DAY;
      const previous = (await scheduleOf(x))!;
      await known(x, day);
      await x.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: [{ cardId: 200, schedule: previous, suspended: true }],
      });
      await bring(x, at([6], false));
    });
    expect(await onHold(d)).toBe(hold);
  });

  it("the Undo of 'I know it' leaves what was done before it", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], true));
      await change(x, 2, "first", false);
      await change(x, 2, "first", true);
      const previous = (await scheduleOf(x))!;
      await known(x, 3);
      await x.repo.append({
        type: "NativeCardsChanged",
        lang: "nl",
        reason: "undo",
        changes: [{ cardId: 200, schedule: previous, suspended: true }],
      });
      await bring(x, at([6], false));
    });
    expect(await onHold(d)).toBe(true);
  });

  it("held by the setting and then put on hold in Anki: the setting leaves it on hold", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      await change(x, 3, "reverse", true);
      await bring(x, at([], true));
      expect(await bring(x, at([], true))).toEqual([]);
      await change(x, 4, "reverse", false);
      expect(await onHold(x)).toBe(true);
      // Taken off hold in Anki, it comes back like any other card.
      await bring(x, at([], false));
    });
    expect(await onHold(d)).toBe(false);
  });

  it("an older file changes nothing", async () => {
    for (const now of [true, false]) {
      const d = await one(async (x) => {
        await bring(x, at([], !now));
        await bring(x, at([6], now));
        expect(await bring(x, at([], !now))).toEqual([]);
        await x.repo.append(at([], !now));
      });
      expect(await onHold(d)).toBe(now);
    }
  });

  it("a third import follows Anki again", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      await bring(x, at([6], true));
      await bring(x, at([6, 30], false));
      expect(await onHold(x)).toBe(false);
      await bring(x, at([6, 30, 60], true));
    });
    expect(await onHold(d)).toBe(true);
  });

  it("an event without the field leaves the hold as it is", async () => {
    for (const hold of [true, false]) {
      const d = await one(async (x) => {
        await bring(x, at([], hold));
        const events = await newInImport(x.repo, "nl", [at([6], !hold)]);
        const bare = structuredClone(events) as Extract<AppEvent, { type: "NativeReviewsAdded" }>[];
        delete bare[0]!.holds;
        await x.repo.appendAll(bare);
        expect(await reviewsOf(x)).toHaveLength(7);
      });
      expect(await onHold(d)).toBe(hold);
    }
  });

  /** The second of the day at which `file` has the answers of the card. */
  const IN_ANKI = 20_000 / DAY;
  const DONE: [string, boolean, (d: Device, day: number) => Promise<unknown>][] = [
    ["put on hold", true, (d, day) => change(d, day, "reverse", true)],
    ["taken off hold", false, (d, day) => change(d, day, "first", false)],
    ["answered", false, (d, day) => answer(d, day)],
    ["marked 'I know it'", false, known],
    ["'Learn it again'", false, again],
  ];

  /** An answer is weighed by its time: one that Anki answered after gives way to Anki's hold. */
  const wins = (act: (typeof DONE)[number][2], answers: number[]) =>
    act !== DONE[2]![2] || !answers.length;

  /** Anki has it on hold or not at the first import. A card on hold can't be answered. */
  const starts = (act: (typeof DONE)[number][2], hold: boolean) =>
    [[6, 30], []].flatMap((answers): [number[], boolean][] =>
      (act === DONE[2]![2] ? [false] : [hold, !hold]).map((before) => [answers, before]),
    );

  it("what the English to Dutch setting holds stays on hold", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      await change(x, 3, "reverse", true);
      await bring(x, at([6], true));
      await bring(x, at([6, 30], false));
    });
    expect(await onHold(d)).toBe(true);
  });

  it.each(DONE)("%s here since the last import: that holds", async (_, hold, act) => {
    for (const [answers, before] of starts(act, hold)) {
      const expected = wins(act, answers) ? hold : !hold;
      const d = await one(async (x) => {
        await bring(x, at([], before));
        await act(x, 3);
        await bring(x, at(answers, !hold));
        expect(await onHold(x)).toBe(expected);
        // Nor does Anki's hold, which did not change since, come with later answers. Those
        // answers are newer than one given here, so after it Anki answered last.
        await bring(x, at([6, 30, 60], !hold));
      });
      expect(await onHold(d)).toBe(act === DONE[2]![2] ? !hold : hold);
    }
  });

  it.each(DONE)("%s on another device, before or after: that holds", async (_, hold, act) => {
    for (const [answers, before] of starts(act, hold)) {
      const day = answers.length ? 3 : 40;
      clock = T0;
      const [a, b] = [await device("a"), await device("b")];
      await bring(a, at([], before));
      await sync(a, b);
      if (day === 3) await act(b, day);
      clock = Math.max(clock, T0 + 31 * DAY);
      await bring(a, at([6, 30], !hold));
      if (day === 40) await act(b, day);
      await sync(a, b);
      const got = await tables(a);
      expect(await tables(b)).toEqual(got);
      for (const d of [a, b]) {
        await d.repo.rebuild();
        expect(await tables(d)).toEqual(got);
        expect(await onHold(d)).toBe(wins(act, answers) ? hold : !hold);
      }
    }
  });

  it("an answer given here that Anki has too does not stand in the way", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      // The newest on both sides. Anki keeps another millisecond of the same second.
      await answer(x, 6 + IN_ANKI + 400 / DAY);
      await bring(x, at([6], true));
    });
    expect(await onHold(d)).toBe(true);
  });

  it.each([
    ["answered in Anki after it: Anki's hold", 4, true],
    ["answered here after Anki: the card stays", 32, false],
  ])("an answer of another device that Anki does not have, %s", async (_, day, hold) => {
    clock = T0;
    const [a, b] = [await device("a"), await device("b")];
    await bring(a, at([], false));
    await sync(a, b);
    await answer(b, day, 1);
    clock = Math.max(clock, T0 + 33 * DAY);
    await bring(a, at([6, 30], true));
    await sync(a, b);
    for (const d of [a, b]) expect(await onHold(d)).toBe(hold);
    expect(await tables(b)).toEqual(await tables(a));
  });

  it("what was done here before the last import does not count", async () => {
    const d = await one(async (x) => {
      await bring(x, at([], false));
      await known(x, 3);
      await bring(x, at([6], false));
      await bring(x, at([6, 30], true));
    });
    expect(await onHold(d)).toBe(true);
  });

  describe("that went into another one", () => {
    const two = (a: Partial<InAnki>, b: Partial<InAnki>) =>
      file(
        { id: 20, answers: PAST, due: 5, key: "kat", ...a },
        { id: 30, answers: [-9, -5], due: 3, key: "kat", ...b },
      );
    const merge = ({ repo }: Device, suspended = false) =>
      repo.append({
        type: "NativeCardsMerged",
        lang: "nl",
        merges: [
          {
            keep: 20,
            from: [30],
            fill: {},
            more: {},
            // Not as the cards are, so the schedule is worked out here.
            cards: [{ card: 200, from: [300], before: [null, null], schedule: null, suspended }],
            moves: [],
          },
        ],
      });

    it("is on hold when both are in Anki, and comes off with one of them", async () => {
      const d = await one(async (x) => {
        await bring(x, two({}, {}));
        await merge(x);
        await bring(x, two({ hold: true }, { answers: [-9, -5, 8] }));
        expect(await onHold(x)).toBe(false);
        await bring(x, two({ hold: true }, { answers: [-9, -5, 8], hold: true }));
        expect(await onHold(x)).toBe(true);
        await bring(x, two({ hold: true }, { answers: [-9, -5, 8, 12] }));
      });
      expect(await onHold(d)).toBe(false);
    });

    it("the two can stand in two events of one file", async () => {
      const [first, second, third] = [
        [{}, {}],
        [{ hold: true }, { hold: true }],
        [{}, { hold: true }],
      ].map(([a, b]) => [
        file({ id: 20, answers: PAST, due: 5, key: "kat", ...a }),
        file({ id: 30, answers: [-9, -5], due: 3, key: "kat", ...b }),
      ]);
      const d = await one(async (x) => {
        const add = async (files: Added[]) =>
          x.repo.appendAll(await newInImport(x.repo, "nl", files));
        await add(first!);
        await merge(x);
        await add(second!);
        expect(await onHold(x)).toBe(true);
        await add(third!);
        expect(await newInImport(x.repo, "nl", third!)).toEqual([]);
      });
      expect(await onHold(d)).toBe(false);
    });

    it("a new card beside a studied one has no say", async () => {
      const d = await one(async (x) => {
        await bring(x, two({ hold: true }, { answers: [] }));
        await merge(x, true);
        expect(await onHold(x)).toBe(true);
        await bring(x, two({ answers: [...PAST, 6] }, { answers: [], hold: true }));
      });
      expect(await onHold(d)).toBe(false);
    });

    it("a file with only one of them does not speak for the other", async () => {
      const d = await one(async (x) => {
        await bring(x, two({}, {}));
        await merge(x);
        await bring(x, file({ id: 30, answers: [-9, -5, 8], key: "kat", hold: true }));
      });
      expect(await onHold(d)).toBe(false);
    });

    it("what was done here before the merge holds after it", async () => {
      const d = await one(async (x) => {
        await bring(x, two({}, {}));
        await known(x, 3);
        await merge(x);
        await bring(
          x,
          two({ answers: [...PAST, 6], hold: true }, { answers: [-9, -5, 8], hold: true }),
        );
      });
      expect(await onHold(d)).toBe(false);
    });
  });
});

describe("the Undo of an answer from before the import", () => {
  /** The schedule with the answer taken back after the import, and of the day without it. */
  async function both(before: Added, later: Added, days: number[], undone: number) {
    const run = async (skip: boolean) => {
      const d = await one(async (x) => {
        const ids: string[] = [];
        await bring(x, before);
        for (const [i, day] of days.entries())
          if (!skip || i !== undone) ids[i] = (await answer(x, day)).id;
        await bring(x, later);
        if (!skip) await undo(x, ids[undone]!);
      });
      return (await scheduleOf(d))!;
    };
    return { got: await run(false), wanted: await run(true) };
  }
  const BARE = file({ id: 20, answers: [], bare: 60 });

  it.each<[string, Added, Added, number[], number]>([
    ["the answer in Anki is newer", FIRST, LATER, [10], 0],
    ["it was the newest", FIRST, LATER, [35], 0],
    ["the last of three", FIRST, LATER, [10, 32, 40], 2],
    ["no past answers here, all of them in the file", BARE, LATER, [10], 0],
    // The kept past still counts (Minor 3 of the re-review of merge 2).
    [
      "no past answers here, a part in the file",
      BARE,
      file({ id: 20, answers: [[2, 3, "review"]], due: 80 }),
      [10],
      0,
    ],
  ])("%s: the card is as it was", async (_, before, later, days, undone) => {
    const { got, wanted } = await both(before, later, days, undone);
    expect(got.due).toBe(wanted.due);
    expect(got.lastReview).toBe(wanted.lastReview);
    expect(got.stability).toBeCloseTo(wanted.stability, 0);
  });

  it("a mark before the answer still counts", async () => {
    let mark: CardSchedule;
    const d = await one(async (x) => {
      await bring(x, FIRST);
      mark = await known(x, 2);
      const { id } = await answer(x, 10);
      await bring(x, file({ id: 20, answers: [...PAST, 1], due: 12 }));
      await undo(x, id);
    });
    expect((await scheduleOf(d))!.due).toBe(mark!.due);
  });
});

describe("two devices", () => {
  it("an answer that comes late counts, also when Anki had every other one", async () => {
    clock = T0;
    const [a, b] = [await device("a"), await device("b")];
    await bring(a, FIRST);
    await sync(a, b);
    await answer(b, 3, 1);
    // Answered here, taken back to Anki, answered there, and brought in once more.
    const inAnki = 20_000 / DAY;
    await answer(a, 4 + inAnki);
    clock = T0 + 11 * DAY;
    await bring(a, file({ id: 20, answers: [...PAST, 4, 10], due: 90 }));
    expect((await scheduleOf(a))!.due).toBe(T0 + 90 * DAY);
    await sync(a, b);
    const all = await reviewsOf(a);
    expect(all).toHaveLength(9);
    const got = (await scheduleOf(a))!;
    expect(got.stability).toBe(replayReviews(all, CTX)!.stability);
    expect(got.due).toBe(T0 + 90 * DAY);
    expect(await tables(b)).toEqual(await tables(a));
  });

  it.each([
    ["the import first", true],
    ["the answer first", false],
  ])("one imports while the other answers (%s): both count, the same on both", async (_, first) => {
    for (const day of [3, 10, 40]) {
      clock = T0;
      const [a, b] = [await device("a"), await device("b")];
      await bring(a, FIRST);
      await sync(a, b);
      if (first) {
        clock = T0 + 31 * DAY;
        await bring(a, LATER);
        await answer(b, Math.max(day, 32), 1);
      } else {
        await answer(b, day, 1);
        clock = Math.max(clock, T0 + 41 * DAY);
        await bring(a, LATER);
      }
      await sync(a, b);
      const got = await tables(a);
      expect(await tables(b)).toEqual(got);
      for (const d of [a, b]) {
        await d.repo.rebuild();
        expect(await tables(d)).toEqual(got);
      }
      const all = await reviewsOf(a);
      expect(all).toHaveLength(9);
      const last = first || day === 40 ? "vuurtoren" : "anki";
      const s = (await scheduleOf(a))!;
      expect(s.reps).toBe(9);
      if (last === "anki") expect(s.due).toBe(T0 + 90 * DAY);
      else expect(s.lastReview).toBe(all.at(-1)!.at);
    }
  });

  it("both import the same file, or one an older one", async () => {
    for (const other of [LATER, file({ id: 20, answers: [...PAST, 6], due: 25 })])
      for (const newerFirst of [true, false]) {
        clock = T0;
        const [a, b] = [await device("a"), await device("b")];
        await bring(a, FIRST);
        await sync(a, b);
        await bring(a, newerFirst ? LATER : other);
        await bring(b, newerFirst ? other : LATER);
        await sync(a, b);
        expect(await tables(b)).toEqual(await tables(a));
        expect(await reviewsOf(a)).toHaveLength(8);
        expect((await scheduleOf(a))!.due).toBe(T0 + 90 * DAY);
      }
  });

  it("each imports a file of its own for the first time: the newer answers win", async () => {
    clock = T0;
    const [a, b] = [await device("a"), await device("b")];
    await bring(a, FIRST);
    await bring(b, LATER);
    await sync(a, b);
    expect(await tables(b)).toEqual(await tables(a));
    expect(await reviewsOf(a)).toHaveLength(8);
    expect(await scheduleOf(a)).toEqual(LATER.cards[0]!.schedule);
  });
});

/**
 * One card on three devices that sync now and then, with answers, marks and holds here, and answers
 * and holds in Anki that come in with a new or an old file. What the card should be is worked out
 * from the log and from Anki alone. `SEEDS` runs more histories, `FROM` starts at another one.
 */
describe("random histories of one card", () => {
  /** The same numbers in every run (mulberry32). */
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
  const SEEDS = Number(process.env["SEEDS"] ?? 60);
  const FROM = Number(process.env["FROM"] ?? 1);
  const cardOf = async ({ repo }: Device) => (await repo.nativeCard("nl", 200))!.card;

  /** Whether the card is on hold, by the rule: a change in Anki counts until it is used here. */
  async function holdByRule({ repo }: Device): Promise<boolean> {
    let hold = false;
    let anki: { hold: boolean; last: number } | undefined;
    /** Changed here since the last import, on hold by it, and held by the setting. */
    let [changed, byImport, setting] = [false, false, false];
    let answersHere = new Map<string, { id: string; at: number }>();
    const second = (at: number) => Math.floor(at / 1000);
    const known = new Set<string>();
    for (const { id, event: e } of (await repo.events()).sort((a, b) => compareHlc(a.hlc, b.hlc))) {
      if (e.type === "CardReviewed") {
        known.add(sameAnswerId(e));
        answersHere.set(id, { id: sameAnswerId(e), at: e.at });
        if (hold && byImport) hold = false;
      } else if (e.type === "CardReviewUndone") {
        const a = answersHere.get(e.reviewId);
        if (a) known.delete(a.id);
        answersHere.delete(e.reviewId);
      } else if (e.type === "NativeCardsChanged") {
        const next = e.changes[0]!.suspended!;
        // The setting holding a card or giving it back is no change of the learner's own.
        const bySetting: boolean = e.reason === "reverse" && (setting || !hold);
        // The setting gives back no card that Anki has on hold and that was not changed here.
        if (e.reason === "reverse" && !next && setting && anki?.hold && !changed) setting = false;
        else {
          if (e.reason === "reverse" && !(hold && next)) setting = next;
          [hold, changed, byImport] = [next, changed || !bySetting, false];
        }
      } else if (e.type === "NativeNotesAdded" || e.type === "NativeReviewsAdded") {
        const ids = (e.reviews ?? []).map(sameAnswerId);
        const fresh = ids.some((a) => !known.has(a));
        for (const a of ids) known.add(a);
        const whole = e.type === "NativeNotesAdded";
        const now = whole
          ? { hold: e.cards[0]!.suspended === true, last: Math.max(...e.reviews!.map((r) => r.at)) }
          : { hold: e.holds![0]!.suspended, last: e.holds![0]!.last! };
        if ((whole && !fresh) || (anki && now.last < anki.last)) continue;
        // Answered here later than Anki's newest answer: this side answered last.
        const inUse = [...answersHere.values()].some((a) => second(a.at) > second(now.last));
        if (!anki) hold = now.hold;
        else if (now.hold !== anki.hold && !changed && !inUse && !setting) {
          // One that is on hold here already stays the learner's own.
          byImport = now.hold && (!hold || byImport);
          hold = now.hold;
        }
        anki = now;
        changed = false;
        answersHere = new Map();
      }
    }
    return hold;
  }

  it("keep every answer, and have the hold, the date and the memory they should", async () => {
    const seen = { onHold: 0, off: 0, ankiLast: 0, ownLast: 0 };
    for (let seed = FROM; seed < FROM + SEEDS; seed++) {
      const pick = random(seed);
      clock = T0;
      const devices = [await device("a"), await device("b"), await device("c")];
      const given: Given[] = [...PAST];
      const files: Added[] = [];
      let [due, hold, day, relearned] = [5, pick([true, false]), 1, -Infinity];
      const put = () => files.push(file({ id: 20, answers: [...given], due, hold }));
      put();
      await bring(devices[0]!, files[0]!);
      for (const d of devices.slice(1)) await sync(devices[0]!, d);
      const brought = new Set([files[0]!]);
      const own = new Map<string, { at: number; rating: 1 | 3 }>();
      const last = new Map<Device, string>();
      const mayRelearn = pick([true, false]);
      for (let step = 0; step < 20; step++) {
        day += pick([0.1, 0.1, 1, 5, 20]);
        clock = Math.max(clock, T0 + day * DAY);
        const d = pick(devices);
        const what = pick([
          ...["answer", "answer", "undo", "hold", "hold", "sync", "sync"],
          ...["Anki", "Anki", "Anki", "hold in Anki", "hold in Anki"],
          ...["import", "import", "import", "import", "whole file"],
          ...(mayRelearn ? ["again"] : []),
        ]);
        if (what === "answer") {
          if ((await cardOf(d)).suspended) continue;
          const rating = pick([1, 3, 3] as const);
          const { id } = await answer(d, day, rating);
          own.set(id, { at: T0 + day * DAY, rating });
          last.set(d, id);
        } else if (what === "undo") {
          const id = last.get(d);
          if (!id || T0 + day * DAY - own.get(id)!.at > DAY) continue;
          await undo(d, id);
          own.delete(id);
          last.delete(d);
        } else if (what === "hold") {
          const suspended = pick([true, false]);
          await d.repo.append({
            type: "NativeCardsChanged",
            lang: "nl",
            reason: pick(["reverse", "first"] as const),
            changes: [{ cardId: 200, suspended }],
          });
        } else if (what === "sync") await sync(d, pick(devices.filter((x) => x !== d)));
        else if (what === "Anki") {
          given.push([day, pick([1, 3, 3] as const), "review"]);
          due = day + pick([0.01, 3, 30, 90]);
          put();
        } else if (what === "hold in Anki") {
          hold = !hold;
          put();
        } else if (what === "again") {
          await again(d, day);
          relearned = T0 + day * DAY;
        } else {
          const f = pick([files.at(-1)!, files.at(-1)!, pick(files)]);
          if (what === "whole file") await d.repo.append(f);
          else {
            await bring(d, f);
            expect(await newInImport(d.repo, "nl", [f]), `seed ${seed}`).toEqual([]);
          }
          brought.add(f);
        }
      }
      const [a, b, c] = devices as [Device, Device, Device];
      for (const [x, y] of [
        [a, b],
        [b, c],
        [a, c],
        [a, b],
      ] as const)
        await sync(x, y);
      const got = await tables(a);
      for (const d of devices) {
        expect(await tables(d), `seed ${seed}`).toEqual(got);
        await d.repo.rebuild();
        expect(await tables(d), `rebuilt, seed ${seed}`).toEqual(got);
      }

      const card = await cardOf(a);
      expect(card.suspended === true, `hold, seed ${seed}`).toBe(await holdByRule(a));
      seen[card.suspended ? "onHold" : "off"]++;
      const all = await reviewsOf(a);
      const inFiles = [...brought].flatMap((f) => f.reviews!);
      expect(new Set(all.map(sameAnswerId)), `seed ${seed}`).toEqual(
        new Set([...own.values(), ...inFiles].map(sameAnswerId)),
      );
      const counted = all.filter((r) => r.at > relearned);
      if (!counted.length) {
        expect(card.schedule, `new, seed ${seed}`).toBeUndefined();
        continue;
      }
      const memory = replayReviews(
        counted.map((r) => ({ ...r, kind: "review" as const })),
        CTX,
      )!;
      const { stability, reps, lastReview } = card.schedule!;
      expect({ reps, lastReview }, `seed ${seed}`).toEqual({
        reps: counted.length,
        lastReview: counted.at(-1)!.at,
      });
      expect(stability / memory.stability, `memory, seed ${seed}`).toBeCloseTo(1, 1);
      // Anki answered last: its date holds.
      const mine = [...own.values()].some((r) => r.at === lastReview);
      seen[mine ? "ownLast" : "ankiLast"]++;
      if (mine || relearned > -Infinity) continue;
      const dues = [...brought].filter((f) => f.reviews!.at(-1)!.at === lastReview);
      expect(
        dues.map((f) => f.cards[0]!.schedule!.due),
        `date, seed ${seed}`,
      ).toContain(card.schedule!.due);
    }
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(SEEDS / 20);
  }, 240_000);
});

describe("making imported words Vuurtoren words", () => {
  /**
   * With the index on `lang` first, SQLite read the whole list of the event again for each note of
   * the language: 4 s for each event of 300 words beside 5,000 words.
   */
  it("finds each note and card by its id", async () => {
    const driver = await createNodeDriver();
    const plans: string[] = [];
    const repo = await createRepository(
      {
        ...driver,
        exec: async (sql, params) => {
          if (/^UPDATE native_(notes SET notetype_id|cards SET deck)/.test(sql))
            for (const r of await driver.exec(`EXPLAIN QUERY PLAN ${sql}`, params))
              plans.push(String(r["detail"]));
          return driver.exec(sql, params);
        },
      },
      { deviceId: "a" },
    );
    const added = file({ id: 20, answers: [] });
    await repo.append(added);
    await repo.append({
      type: "NativeNotesConverted",
      lang: "nl",
      notetypes: [],
      decks: [],
      notes: added.notes,
      cards: [{ id: 200, deck: "Dutch", position: 1 }],
    });
    expect(plans.filter((p) => p.includes("native_"))).toEqual([
      "SEARCH native_notes USING INTEGER PRIMARY KEY (rowid=?)",
      "SEARCH native_cards USING INTEGER PRIMARY KEY (rowid=?)",
    ]);
  });
});
