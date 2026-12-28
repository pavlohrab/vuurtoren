/** Which words the sentences of the day's lesson take, and in what order (300, 303). */
import { type CardRating, type CardSchedule, type DayPlan, type ItemRef, ref } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  AT_9,
  DAY,
  DAY0,
  HOUR,
  type Kit,
  type TodayKit,
  answered,
  cards,
  closeAll,
  scheduleDue,
  stateSet,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";
import { sentenceWords } from "./todaySentences.js";

afterEach(closeAll);

const deck = (level: number) => `Vuurtoren · Woorden ${(level - 1) * 500 + 1}–${level * 500}`;
/** An answer on a card, `ago` study days before DAY0, that says when the card is due next. */
const review = (cardId: number, ago: number, rating: CardRating = 3, dueIn = 5): AppEvent => {
  const at = DAY0 - ago * DAY + 5 * HOUR;
  const schedule = scheduleDue(DAY0 + dueIn * DAY, at);
  return { type: "CardReviewed", lang: "nl", cardId, rating, at, durationMs: 5000, schedule };
};
/** Remembered on two days, the last one `last` days ago, and due in `dueIn` days. */
const ready = (id: number, last = 1, dueIn = 5): AppEvent[] => [
  review(id, last + 6, 3, dueIn),
  review(id, last, 3, dueIn),
];
const START: AppEvent = { type: "SettingChanged", key: "start:nl", value: DAY0 - 40 * DAY };
/** Words with a card each, ids from 1, in a deck of this level. */
const words = (keys: readonly string[], level = 1, from = 1): AppEvent =>
  cards(keys.map((key, i) => ({ key, id: from + i, deck: deck(level) })));
/** Each answer says what schedule the card had, so that its own is taken as it is. */
function inTurn(events: readonly AppEvent[]): AppEvent[] {
  const had = new Map<number, CardSchedule>();
  return events.map((e) => {
    if (e.type !== "CardReviewed") return e;
    const previous = had.get(e.cardId);
    had.set(e.cardId, e.schedule);
    return previous ? { ...e, previous } : e;
  });
}
const setup = (events: AppEvent[], o: Kit = {}) =>
  todaySetup({
    ...{ starter: [], now: AT_9 + HOUR },
    events: [START, ...usedApp(), ...inTurn(events)],
    ...o,
  });
const plan = (stop: DayPlan["stop"] = "A1", items: ItemRef[] = []): DayPlan => ({
  ...{ day: DAY0, dayEnd: DAY0 + DAY, stop, minutes: 20, pace: 30, cardPace: 9 },
  steps: [
    { kind: "words", items },
    { kind: "sentences", items: [ref.sentence(0)] },
  ],
  ...{ spread: 0, grammarSaved: 0 },
});
const wordsOf = (kit: TodayKit, of = plan()) =>
  sentenceWords({ repo: kit.repo, lang: "nl", plan: of, starterWords: async () => [] });

describe("the words of the day's sentences", () => {
  it("a word needs two remembered days, and today can be the second", async () => {
    const kit = await setup([
      words(["tweemaal", "eenmaal", "gisteren"]),
      review(1, 1),
      review(1, 0),
      review(2, 0),
      review(3, 1),
    ]);
    expect(await wordsOf(kit)).toEqual(["tweemaal"]);
  });

  it("Again today: no sentence today, also when it was right after that", async () => {
    const kit = await setup([
      words(["vergeten", "moeilijk"]),
      ...ready(1),
      { ...review(1, 0, 1), at: AT_9 } as AppEvent,
      { ...review(1, 0, 3), at: AT_9 + 60_000 } as AppEvent,
      // Hard is remembered.
      review(2, 1),
      review(2, 0, 2),
    ]);
    expect(await wordsOf(kit)).toEqual(["moeilijk"]);
  });

  it("a word asked in an exercise today is not asked again", async () => {
    const kit = await setup([
      words(["huis", "boom"]),
      ...ready(1, 0),
      ...ready(2, 0),
      answered("huis", AT_9),
    ]);
    expect(await wordsOf(kit)).toEqual(["boom"]);
  });

  it("today's words come first, then words that are not due", async () => {
    const kit = await setup([
      words(["anker", "zee"]),
      // Due sooner, but not remembered today.
      ...ready(1, 1, 2),
      ...ready(2, 0, 9),
    ]);
    expect(await wordsOf(kit)).toEqual(["zee", "anker"]);
  });

  it("the goal's words come before all others, also before today's", async () => {
    const kit = await setup([
      // At A2 the goal asks Build of the words of A1.
      words(["doel", "doelvandaag"], 1),
      words(["vandaag", "ander"], 3, 3),
      ...ready(1, 1, 20),
      ...ready(2, 0, 20),
      ...ready(3, 0, 2),
      ...ready(4, 1, 1),
    ]);
    expect(await wordsOf(kit, plan("A2"))).toEqual(["doelvandaag", "doel", "vandaag", "ander"]);
  });

  it("a goal word still waits for its two days and its flashcard of today, and one forgotten today has none", async () => {
    const kit = await setup([
      words(["eendag", "wacht", "vergeten"], 1),
      words(["ander"], 3, 4),
      review(1, 0),
      ...ready(2, 1, -1),
      ...ready(3),
      review(3, 0, 1),
      ...ready(4),
    ]);
    expect(await wordsOf(kit, plan("A2"))).toEqual(["ander"]);
  });

  it("a due word that waits has none, on the list or not", async () => {
    const kit = await setup([words(["wacht", "ander"]), ...ready(1, 1, -1), ...ready(2)]);
    expect(await wordsOf(kit)).toEqual(["ander"]);
  });

  it.each([
    ["remembered today", 0],
    ["not due", 1],
  ])(
    "%s: the goal's words first, then one right day at the step, then the date",
    async (_, last) => {
      const build = (key: string, ago: number) =>
        answered(key, DAY0 - ago * DAY, { skill: "form", kind: "scramble", due: DAY0 + 30 * DAY });
      const kit = await setup([
        // At A2 the goal asks Build of the words of A1, and only Understand of those of A2.
        words(["later", "eerder", "halfweg"], 1),
        words(["eigen", "eigenhalf"], 3, 4),
        ...ready(1, last, 9),
        ...ready(2, last, 3),
        ...ready(3, last, 20),
        ...ready(4, last, 1),
        ...ready(5, last, 15),
        build("halfweg", 8),
        build("eigenhalf", 8),
      ]);
      expect(await wordsOf(kit, plan("A2"))).toEqual([
        "halfweg",
        "eerder",
        "later",
        "eigenhalf",
        "eigen",
      ]);
    },
  );

  it("the goal's words come first also after a missed sentence, others then wait (179)", async () => {
    const missed = (key: string) => answered(key, DAY0 - 4 * DAY, { correct: false });
    const kit = await setup([
      words(["laag"], 1),
      words(["hoog", "goed"], 3, 2),
      ...[1, 2, 3].flatMap((id) => ready(id)),
      missed("laag"),
      missed("hoog"),
    ]);
    expect(await wordsOf(kit, plan("A2"))).toEqual(["laag", "goed"]);
  });

  it("a word marked I know it has none while its check waits, and an ignored one never", async () => {
    const kit = await setup([
      words(["weet", "weg", "blijft"]),
      ...[1, 2, 3].flatMap((id) => ready(id, 3)),
    ]);
    await kit.repo.append(stateSet("weet", "known"));
    await kit.repo.append(stateSet("weg", "ignored"));
    expect(await wordsOf(kit)).toEqual(["blijft"]);
  });
});
