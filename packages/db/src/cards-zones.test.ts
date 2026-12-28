/**
 * Two devices with the same events have the same cards, wherever they are. An answer counts its days
 * where it was given (`notBefore`), or by the UTC date when it does not say where that was.
 */
import {
  type CardRating,
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type NativeNotetype,
  answerCard,
  cardNotBefore,
  joinedSchedule,
  knownSchedule,
  nextStudyDayStart,
  replayReviews,
} from "@app/core";
import { afterEach, expect, it, vi } from "vitest";
import { createNodeDriver } from "./node.js";
import { createRepository } from "./repository.js";
import { newInImport } from "./second-import.js";
import type { AppEvent } from "./types.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 2, 1, 12);
const CTX = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const ZONES = ["Europe/Amsterdam", "UTC", "America/New_York", "Pacific/Auckland"];
const WORD: NativeNotetype = {
  id: "word",
  name: "Word",
  kind: "standard",
  fields: ["Word"],
  templates: [{ name: "R", front: "{{Word}}", back: "{{Word}}" }],
  css: "",
  vocab: { word: "Word" },
};

afterEach(() => void vi.unstubAllEnvs());

/** The same choices in every run (mulberry32). */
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

let clock = T0;
async function device(id: string) {
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: id.repeat(12), now: () => clock++ });
  return { driver, repo };
}
type Device = Awaited<ReturnType<typeof device>>;

type Added = Extract<AppEvent, { type: "NativeNotesAdded" }>;
function added(id: number, reviews: CardReview[]): Added {
  const schedule = replayReviews(reviews, CTX);
  return {
    type: "NativeNotesAdded",
    lang: "nl",
    origin: "anki",
    notetypes: [WORD],
    decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
    notes: [{ id, notetypeId: WORD.id, fields: ["fiets"], tags: [], key: "fiets" }],
    cards: [
      {
        id: id * 10,
        noteId: id,
        ord: 0,
        deck: "Dutch",
        position: 0,
        ...(schedule && { schedule }),
      },
    ],
    reviews,
  };
}

/** Two cards of one word become one, as the web app works it out. */
async function merge(repo: Device["repo"], keep: number, from: number): Promise<AppEvent> {
  const col = await repo.nativeCollection("nl", []);
  const cards = [keep, from].map((id) => col.cards.find((c) => c.noteId === id)!);
  return {
    type: "NativeCardsMerged",
    lang: "nl",
    merges: [
      {
        keep,
        from: [from],
        fill: {},
        more: {},
        cards: [
          {
            card: cards[0]!.id,
            from: [cards[1]!.id],
            before: cards.map(({ schedule: s }) =>
              s ? { lastReview: s.lastReview, due: s.due, stability: s.stability } : null,
            ),
            schedule: joinedSchedule(
              cards.flatMap(({ id, schedule }) =>
                schedule ? [{ schedule, answers: col.reviews.filter((r) => r.cardId === id) }] : [],
              ),
              CTX,
            ),
            suspended: false,
          },
        ],
        moves: [],
      },
    ],
  };
}

/** The cards and their answers, as stored. */
const stored = async ({ driver }: Device) => ({
  cards: await driver.exec("SELECT * FROM native_cards ORDER BY id"),
  reviews: await driver.exec("SELECT * FROM native_reviews ORDER BY rowid"),
});

const send = async (from: Device, to: Device) =>
  expect((await to.repo.importEvents(await from.repo.exportEvents())).failed).toEqual([]);

it("the same events give the same cards in every time zone", async () => {
  const SEEDS = Number(process.env["SEEDS"] ?? 40);
  const did: Record<string, number> = {};
  const different: string[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    clock = T0;
    const pick = random(seed);
    const pair = [
      { ...(await device("a")), zone: pick(ZONES) },
      { ...(await device("b")), zone: pick(ZONES) },
    ] as const;
    const inAnki = new Map(
      [1, 2, 3].map((id) => [
        id,
        [20, 11, 10.5, 4].slice(pick([0, 1, 4])).map((d, i): CardReview => ({
          cardId: id * 10,
          at: T0 - d * DAY + id * 1000,
          rating: pick([1, 3, 3]),
          kind: i ? "review" : "learn",
          durationMs: 0,
        })),
      ]),
    );
    await pair[0].repo.appendAll([...inAnki].map(([id, reviews]) => added(id, reviews)));
    await send(pair[0], pair[1]);

    const given: { on: Device; card: number; id: string; at: number; practice: boolean }[] = [];
    const before = new Map<string, CardSchedule | undefined>();
    const marks: { on: Device; event: Extract<AppEvent, { type: "NativeCardsChanged" }> }[] = [];
    const count = (what: string) => (did[what] = (did[what] ?? 0) + 1);

    for (let step = 0; step < 30; step++) {
      clock += pick([20_000, 10 * 60_000, 5 * HOUR, 9 * HOUR, DAY, 3 * DAY]);
      const d = pick(pair);
      vi.stubEnv("TZ", d.zone);
      const cards = (await d.repo.nativeCollection("nl", [])).cards;
      const card = pick(cards);
      const what = pick(
        ["answer", "answer", "answer", "answer", "undo", "correct", "merge"].concat([
          "send",
          "send",
          "mark",
          "unmark",
          "Anki",
        ]),
      );
      if (what === "answer") {
        const [at, rating] = [clock, pick([1, 2, 3, 3, 4] as CardRating[])];
        // Without a day: as before 0.5.0.
        const notBefore = pick([undefined, nextStudyDayStart(at), nextStudyDayStart(at)]);
        const practice = pick([true, false]);
        const { id } = await d.repo.append({
          type: "CardReviewed",
          lang: "nl",
          cardId: card.id,
          rating,
          at,
          durationMs: 1000,
          schedule: cardNotBefore(answerCard(card.schedule, rating, at, CTX, notBefore), notBefore),
          ...(notBefore === undefined ? {} : { notBefore }),
          ...(card.schedule ? { previous: card.schedule } : {}),
          ...(practice ? { via: "practice" } : {}),
        });
        before.set(id, card.schedule);
        given.push({ on: d, card: card.id, id, at, practice });
      } else if (what === "undo" || what === "correct") {
        const own = given.filter((x) => x.on === d && x.practice === (what === "correct"));
        if (!own.length) continue;
        const x = pick(own);
        given.splice(given.indexOf(x), 1);
        if (what === "undo") {
          await d.repo.append({
            type: "CardReviewUndone",
            lang: "nl",
            cardId: x.card,
            reviewId: x.id,
          });
        } else {
          const previous = before.get(x.id);
          const notBefore = pick([undefined, nextStudyDayStart(x.at)]);
          const next = answerCard(previous, 3, x.at, CTX, notBefore);
          await d.repo.append({
            type: "CardReviewed",
            lang: "nl",
            cardId: x.card,
            rating: 3,
            at: x.at,
            durationMs: 1000,
            schedule: cardNotBefore(next, notBefore),
            ...(notBefore === undefined ? {} : { notBefore }),
            ...(previous ? { previous } : {}),
            via: "practice",
            corrects: x.id,
          });
        }
      } else if (what === "merge") {
        const other = cards.find((c) => c.noteId !== card.noteId);
        if (!other || pick([true, false])) continue;
        await d.repo.append(await merge(d.repo, card.noteId, other.noteId));
      } else if (what === "send") {
        await send(d, d === pair[0] ? pair[1] : pair[0]);
      } else if (what === "mark") {
        const schedule = knownSchedule(card.schedule, clock, () => 0.5);
        const known: Extract<AppEvent, { type: "NativeCardsChanged" }> = {
          type: "NativeCardsChanged",
          lang: "nl",
          reason: "known",
          changes: [{ cardId: card.id, schedule, suspended: false }],
        };
        await d.repo.append(known);
        marks.push({
          on: d,
          event: {
            ...known,
            reason: "undo",
            changes: [
              {
                cardId: card.id,
                schedule: card.schedule ?? null,
                suspended: false,
                was: { cardId: card.id, position: card.position, suspended: false, schedule },
              },
            ],
          },
        });
      } else if (what === "unmark") {
        const own = marks.filter((m) => m.on === d);
        if (!own.length) continue;
        const m = pick(own);
        marks.splice(marks.indexOf(m), 1);
        await d.repo.append(m.event);
      } else if (what === "Anki") {
        const id = pick([1, 2, 3]);
        const list = inAnki.get(id)!;
        const kind = list.length ? "review" : "learn";
        list.push({ cardId: id * 10, at: clock, rating: pick([1, 3]), kind, durationMs: 0 });
        await d.repo.appendAll(await newInImport(d.repo, "nl", [added(id, [...list])]));
      }
      count(what);
    }
    await send(pair[0], pair[1]);
    await send(pair[1], pair[0]);
    const events = [...(await pair[0].repo.exportEvents()), ...(await pair[1].repo.exportEvents())];
    const own = await stored(pair[0]);
    const compare = async (d: Device, how: string) => {
      if (JSON.stringify(await stored(d)) !== JSON.stringify(own))
        different.push(`seed ${seed}, ${how}`);
    };
    await compare(pair[1], "the other device");
    for (const zone of ZONES) {
      vi.stubEnv("TZ", zone);
      const other = await device("c");
      await other.repo.importEvents(events);
      await compare(other, zone);
      await other.repo.rebuild();
      await compare(other, `rebuilt in ${zone}`);
      await other.repo.close();
    }
    for (const d of pair) await d.repo.close();
  }
  expect(different).toEqual([]);
  for (const what of ["answer", "undo", "correct", "merge", "mark", "unmark", "Anki"])
    expect(did[what], what).toBeGreaterThan(SEEDS / 4);
}, 300_000);

it("an answer keeps the day it was given in when the answers are read", async () => {
  const d = await device("a");
  await d.repo.append(added(1, []));
  const notBefore = T0 + 16 * HOUR;
  await d.repo.append({
    type: "CardReviewed",
    lang: "nl",
    cardId: 10,
    rating: 3,
    at: T0,
    durationMs: 1000,
    schedule: answerCard(undefined, 3, T0, CTX, notBefore),
    notBefore,
  });
  const days = (list: readonly CardReview[]) => list.map((r) => r.notBefore);
  expect(days(await d.repo.nativeReviews("nl"))).toEqual([notBefore]);
  expect(days((await d.repo.nativeCollection("nl", [])).reviews)).toEqual([notBefore]);
  await d.repo.close();
});
