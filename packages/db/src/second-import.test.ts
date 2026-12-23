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

  it("also when the event holds the whole file, as 0.4.9 writes it", async () => {
    const d = await one(async (x) => {
      await x.repo.append(FIRST);
      await x.repo.append(LATER);
    });
    expect(await reviewsOf(d)).toHaveLength(8);
    expect(await scheduleOf(d)).toEqual(LATER.cards[0]!.schedule);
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
