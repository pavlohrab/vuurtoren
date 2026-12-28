/** The days on Review's four buttons are the days that the answer gives (307), as in Anki. */
import { type CardRating, DEFAULT_DECK_OPTIONS, formatWait } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  cards,
  closeAll,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const RATINGS = [1, 2, 3, 4] as const;
const DECKS = [
  { deck: "Long", maxInterval: 36_500 },
  { deck: "Month", maxInterval: 30 },
  { deck: "Week", maxInterval: 7 },
] as const;

function randomOf(seed: number) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
}

const decks: AppEvent[] = DECKS.map(({ deck, maxInterval }) => ({
  type: "NativeDeckOptionsSet",
  lang: "nl",
  deck,
  options: { ...DEFAULT_DECK_OPTIONS, maxInterval },
}));

/** `n` due cards of all kinds, ids from 1, among cards that are due in the next months. */
function someCards(int: ReturnType<typeof randomOf>, n: number): AppEvent[] {
  const due = Array.from({ length: n }, (_, i) => ({
    key: `due${i}`,
    id: i + 1,
    due: DAY0 - int(0, 5) * DAY,
    lastReview: DAY0 - int(6, 40) * DAY - int(0, 23) * HOUR,
    stability: int(2, 600) / 10,
    deck: DECKS[int(0, 2)]!.deck,
  }));
  const fresh = Array.from({ length: 5 }, (_, i) => ({ key: `new${i}`, id: 500 + i }));
  const later = Array.from({ length: 400 }, (_, i) => {
    const at = DAY0 + int(1, 80) * DAY + int(0, 23) * HOUR;
    return { key: `later${i}`, id: 1000 + i, due: at, deck: "Long" };
  });
  return [cards([...due, ...fresh, ...later]), ...decks];
}

const kitOf = (events: AppEvent[], o: Kit = {}) =>
  todaySetup({ starter: [], ...o, events: [...usedApp(), ...events] });
const scheduleOf = async (kit: TodayKit, id: number) =>
  (await kit.repo.nativeCard("nl", id))!.card.schedule!;
const buttons = async (kit: TodayKit, id: number) => (await kit.services.reviewIntervals!(id))!;
/** What a button would say for the date that was saved. */
const saved = async (kit: TodayKit, id: number) => {
  const { due, lastReview } = await scheduleOf(kit, id);
  return formatWait(due, lastReview);
};
const daysOf = (interval: string) => Number(/^(\d+)d$/.exec(interval)?.[1] ?? NaN);

describe("the days on the buttons", () => {
  it("are those of the answer, on any card, load and week", async () => {
    const wrong: unknown[] = [];
    let asked = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const int = randomOf(seed * 7919);
      const reviewWeek = Array.from({ length: 7 }, () => [0, 0.5, 1][int(0, 2)]!);
      const kit = await kitOf(someCards(int, 30), { settings: { reviewWeek } });
      for (const id of [...Array.from({ length: 30 }, (_, i) => i + 1), 500, 501, 502, 503, 504]) {
        const says = await buttons(kit, id);
        // The person takes a while over some cards.
        kit.clock.set(kit.clock.now() + int(1, 600) * 1000);
        const rating = RATINGS[int(0, 3)]!;
        await kit.services.answerReview(id, rating, 1000);
        const got = await saved(kit, id);
        asked++;
        if (says[rating] !== got) wrong.push({ seed, id, rating, says, got });
        const [hard, good, easy] = [daysOf(says[2]), daysOf(says[3]), daysOf(says[4])];
        if (hard > good || good >= easy) wrong.push({ seed, id, order: says });
      }
    }
    expect(asked).toBe(420);
    expect(wrong).toEqual([]);
  });

  const crowded = (): AppEvent[] => someCards(randomOf(99), 12);

  it("read how many cards are due once for a card, and never for the queue", async () => {
    const kit = await kitOf(crowded());
    const counts = vi.spyOn(kit.repo, "nativeDueCounts");
    expect((await kit.services.reviewQueue()).cards.length).toBeGreaterThan(5);
    expect(counts).not.toHaveBeenCalled();
    await buttons(kit, 1);
    expect(counts).toHaveBeenCalledTimes(1);
  });

  it("an answer without them gives the same date", async () => {
    const [seen, unseen] = [await kitOf(crowded()), await kitOf(crowded())];
    for (let id = 1; id <= 12; id++) {
      await buttons(seen, id);
      const rating = RATINGS[id % 4]!;
      for (const kit of [seen, unseen]) await kit.services.answerReview(id, rating, 1000);
      expect(await scheduleOf(unseen, id)).toEqual(await scheduleOf(seen, id));
    }
  });

  it("a blank in the reader gives the date of the button of its answer", async () => {
    const kit = await kitOf(crowded());
    for (let id = 1; id <= 12; id++) {
      const says = await buttons(kit, id);
      expect(await kit.cloze(`due${id - 1}`, true, id % 2 === 0)).toBe(true);
      const [review] = await kit.repo.nativeCardReviews("nl", [id]);
      expect(await saved(kit, id)).toBe(says[review!.rating as CardRating]);
    }
  });
});
