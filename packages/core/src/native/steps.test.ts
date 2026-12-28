/**
 * The flashcards' dates work as in Anki (decision 307): steps run within the day, Hard, Good and
 * Easy give the FSRS days, and days count from 4:00 where the answer was given. The rules are those
 * of `rslib/src/scheduler/states` in Anki.
 */
import { FSRS } from "ts-fsrs";
import { FSRS6_MODEL_BOUNDS, FSRS6Algorithm } from "ts-fsrs/models/fsrs-6";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { formatWait, previewCard, answerCard, cardNotBefore, replayReviews } from "./index.js";
import { DEFAULT_FSRS_PARAMS } from "./schedule.js";
import { nextStudyDayStart } from "./text.js";
import {
  type CardRating,
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  type DeckOptions,
} from "./types.js";

const MIN = 60_000;
const DAY = 86_400_000;
const ctxOf = (options: Partial<DeckOptions> = {}) => ({
  options: { ...DEFAULT_DECK_OPTIONS, ...options },
  params: DEFAULT_FSRS_PARAMS,
  fuzz: false,
});
const ctx = ctxOf();
/** 20:00 in local time, 8 hours before the study day ends. */
const EVENING = new Date(2026, 5, 1, 20).getTime();
/** When the study day of that evening ends. */
const END = nextStudyDayStart(EVENING);
/** FSRS-6 alone, without a scheduler around it. */
const plain = new FSRS6Algorithm([...DEFAULT_FSRS_PARAMS], true, FSRS6_MODEL_BOUNDS);
const RATINGS = [1, 2, 3, 4] as const;
/** The days of FSRS-6 before they are rounded, from its published formula. */
const plainInterval = (stability: number, retention: number) => {
  const decay = -DEFAULT_FSRS_PARAMS[20]!;
  return (stability * (retention ** (1 / decay) - 1)) / (0.9 ** (1 / decay) - 1);
};

const known = (at: number, days = 30): CardSchedule => ({
  due: at,
  stability: days,
  difficulty: 5,
  scheduledDays: days,
  learningSteps: 0,
  reps: 5,
  lapses: 0,
  state: 2,
  lastReview: at - days * DAY,
});

/** The answer as the app saves it. */
const answer = (s: CardSchedule | undefined, r: CardRating, at: number, c = ctx) => {
  const dayEnd = nextStudyDayStart(at);
  return cardNotBefore(answerCard(s, r, at, c, dayEnd), dayEnd);
};

/** What the four buttons say. */
const buttons = (s: CardSchedule | undefined, at: number, c = ctx) => {
  const p = previewCard(s, at, c, nextStudyDayStart(at));
  return RATINGS.map((r) => formatWait(p[r].due, at)).join(" ");
};

describe("the days of each answer, beside plain FSRS", () => {
  /** [rating, study days since the answer before it, what it gives] */
  type Row = [CardRating, number, string];
  const table: [string, "new" | "known", Row[]][] = [
    [
      "new Good Good",
      "new",
      [
        [3, 0, "10m"],
        [3, 0, "2d"],
        [3, 2, "11d"],
      ],
    ],
    [
      "new Again Good Good",
      "new",
      [
        [1, 0, "1m"],
        [3, 0, "10m"],
        [3, 0, "1d"],
        [3, 1, "2d"],
      ],
    ],
    [
      "new Hard Hard Good",
      "new",
      [
        [2, 0, "6m"],
        [2, 0, "6m"],
        [3, 0, "10m"],
        [3, 0, "1d"],
      ],
    ],
    [
      "known Again Good",
      "known",
      [
        [1, 30, "10m"],
        [3, 0, "2d"],
      ],
    ],
    [
      "known Again Again Good",
      "known",
      [
        [1, 30, "10m"],
        [1, 0, "10m"],
        [3, 0, "1d"],
      ],
    ],
    ["known Hard", "known", [[2, 30, "2mo"]]],
    ["known Good", "known", [[3, 30, "3mo"]]],
    ["known Easy", "known", [[4, 30, "4mo"]]],
  ];

  it.each(table)("%s", (_, start, rows) => {
    let at = EVENING;
    let s = start === "known" ? known(at) : undefined;
    let memory = s ? { stability: s.stability, difficulty: s.difficulty } : null;
    for (const [rating, days, gives] of rows) {
      s = answer(s, rating, at);
      memory = plain.next_state(memory, days, rating);
      expect(formatWait(s.due, at)).toBe(gives);
      expect(s.stability).toBeCloseTo(memory.stability, 6);
      expect(s.difficulty).toBeCloseTo(memory.difficulty, 6);
      if (s.state === 2) {
        expect(s.scheduledDays).toBe(plain.next_interval(memory.stability, 0.9));
        expect(s.due).toBe(at + s.scheduledDays * DAY);
      }
      at = s.due;
    }
  });
});

describe("steps", () => {
  it("keep their minutes when the answer is saved", () => {
    const again = answer(undefined, 1, EVENING);
    expect(again).toMatchObject({ state: 1, learningSteps: 0, due: EVENING + MIN });
    const good = answer(again, 3, again.due);
    expect(good).toMatchObject({ state: 1, learningSteps: 1, due: again.due + 10 * MIN });
    const missed = answer(known(EVENING), 1, EVENING);
    expect(missed).toMatchObject({ state: 3, learningSteps: 0, due: EVENING + 10 * MIN });
  });

  it("start over with Again, however often", () => {
    let s = answer(undefined, 3, EVENING);
    for (let i = 0; i < 5; i++) {
      const at = s.due;
      s = answer(s, 1, at);
      expect(s).toMatchObject({ state: 1, learningSteps: 0, due: at + MIN });
    }
  });

  it("that pass 4:00 are due when that study day starts", () => {
    const late = new Date(2026, 5, 2, 3, 55).getTime();
    expect(answer(undefined, 3, late).due).toBe(new Date(2026, 5, 2, 4).getTime());
    const hours = ctxOf({ learningSteps: [1, 720] });
    expect(answer(undefined, 3, EVENING, hours).due).toBe(new Date(2026, 5, 2, 4).getTime());
  });

  it("of days are due from the start of that study day, and stay steps", () => {
    const c = ctxOf({ learningSteps: [10, 1440, 3 * 1440], relearningSteps: [2 * 1440] });
    for (const hour of [4, 9, 20, 27]) {
      const at = new Date(2026, 5, 1, hour).getTime();
      const first = answer(undefined, 3, at, c);
      expect(first).toMatchObject({
        state: 1,
        learningSteps: 1,
        due: new Date(2026, 5, 2, 4).getTime(),
      });
      const next = new Date(2026, 5, 2, hour).getTime();
      const second = answer(first, 3, next, c);
      expect(second).toMatchObject({
        state: 1,
        learningSteps: 2,
        due: new Date(2026, 5, 5, 4).getTime(),
      });
      // Again starts over, and Good after the last step gives the FSRS days.
      const later = new Date(2026, 5, 5, hour).getTime();
      expect(answer(second, 1, later, c)).toMatchObject({ state: 1, learningSteps: 0 });
      expect(answer(second, 3, later, c).state).toBe(2);
      expect(answer(known(at), 1, at, c)).toMatchObject({
        state: 3,
        due: new Date(2026, 5, 3, 4).getTime(),
      });
    }
  });

  it("Hard on the first step waits as in Anki", () => {
    const wait = (learningSteps: number[]) =>
      answer(undefined, 2, new Date(2026, 5, 1, 4).getTime(), ctxOf({ learningSteps })).due;
    const from = new Date(2026, 5, 1, 4).getTime();
    expect(wait([10])).toBe(from + 15 * MIN);
    expect(wait([1, 10])).toBe(from + 5.5 * MIN);
    // At most a day more than the step, in whole days.
    expect(wait([3 * 1440])).toBe(new Date(2026, 5, 5, 4).getTime());
    // A day and a half is two days.
    expect(wait([1440])).toBe(new Date(2026, 5, 3, 4).getTime());
    expect(wait([2 * 1440, 1440])).toBe(new Date(2026, 5, 3, 4).getTime());
  });

  it("a card on a step that the deck no longer has is on the last one", () => {
    const s = { ...answer(undefined, 3, EVENING), learningSteps: 2 };
    const p = previewCard(s, s.due, ctx);
    expect(p[1]).toMatchObject({ state: 1, learningSteps: 0, due: s.due + MIN });
    expect(p[2]).toMatchObject({ state: 1, learningSteps: 1, due: s.due + 10 * MIN });
    expect(p[3].state).toBe(2);
  });

  it("a deck without steps gives days at once for an interval of half a day or more", () => {
    const c = ctxOf({ learningSteps: [], relearningSteps: [] });
    for (const r of [2, 3, 4] as const)
      expect(answerCard(undefined, r, EVENING, c, END).state).toBe(2);
    expect(answerCard(known(EVENING), 1, EVENING, c, END)).toMatchObject({ state: 2, lapses: 1 });
  });

  describe("a deck without steps, for an interval under half a day", () => {
    const c = ctxOf({ learningSteps: [], relearningSteps: [], desiredRetention: 0.96 });
    const NOON = new Date(2026, 5, 1, 12).getTime();
    /** Its last answer was 98 days ago. */
    const weak: CardSchedule = {
      ...known(NOON, 98),
      stability: 0.42437996,
      difficulty: 5.20002037,
      scheduledDays: 2,
    };

    it("a missed card waits that interval in relearning", () => {
      expect(answer(weak, 1, NOON, c)).toMatchObject({
        state: 3,
        learningSteps: 0,
        scheduledDays: 0,
        lapses: 1,
        due: NOON + 8885 * 1000,
      });
    });

    it("a new card waits it in learning, and Easy gives days", () => {
      const p = previewCard(undefined, NOON, c);
      expect(p[1]).toMatchObject({ state: 1, learningSteps: 0, scheduledDays: 0 });
      const days = plainInterval(p[1].stability, 0.96);
      expect(p[1].due).toBe(NOON + Math.floor(days * 86_400) * 1000);
      expect(p[4].state).toBe(2);
    });

    it("one that passes 4:00 is due when that study day starts", () => {
      const late = new Date(2026, 5, 2, 3).getTime();
      const s = { ...weak, lastReview: late - 98 * DAY };
      expect(answer(s, 1, late, c)).toMatchObject({
        state: 3,
        due: new Date(2026, 5, 2, 4).getTime(),
      });
    });

    it("the card is in its step, not one that the old rule kept waiting", () => {
      const missed = answer(weak, 1, NOON, c);
      const p = previewCard(missed, missed.due, c);
      expect(p[1]).toMatchObject({ state: 3, lapses: 1 });
      expect(p[2]).toMatchObject({ state: 3, scheduledDays: 0 });
      expect(p[2].due).toBeLessThan(missed.due + DAY / 2);
      expect(p[4]).toMatchObject({ state: 2 });
    });

    it("parameters without a same-day memory give days", () => {
      for (const i of [17, 18]) {
        const params = DEFAULT_FSRS_PARAMS.map((w, k) => (k === i ? 0 : w));
        expect(answer(weak, 1, NOON, { ...c, params }).state).toBe(2);
      }
    });
  });

  it("left undone are due the next day at the same step", () => {
    const s = answer(undefined, 3, EVENING);
    const next = new Date(2026, 5, 2, 9).getTime();
    expect(answer(s, 2, next)).toMatchObject({ state: 1, learningSteps: 1, due: next + 10 * MIN });
    expect(answer(s, 3, next).state).toBe(2);
    const first = answer(undefined, 1, EVENING);
    expect(answer(first, 3, next)).toMatchObject({ state: 1, learningSteps: 1 });
  });
});

describe("the order of the buttons", () => {
  it("after a miss the four buttons differ", () => {
    const again = answer(undefined, 1, EVENING);
    expect(buttons(again, again.due)).toBe("1m 6m 10m 2d");
    const missed = answer(known(EVENING), 1, EVENING);
    expect(buttons(missed, missed.due)).toBe("10m 15m 2d 4d");
  });

  it("Easy is a day later than Good would be, also when Good is a step", () => {
    // A weak memory: FSRS gives both 1 day.
    const weak = (state: 1 | 3, learningSteps: number): CardSchedule => ({
      ...known(EVENING),
      state,
      learningSteps,
      stability: 0.3,
      lastReview: EVENING - MIN,
      due: EVENING,
    });
    expect(previewCard(weak(1, 1), EVENING, ctx, END)[3].scheduledDays).toBe(1);
    for (const s of [weak(1, 0), weak(1, 1), weak(3, 0)]) {
      const easy = previewCard(s, EVENING, ctx, END)[4];
      expect(easy).toMatchObject({ state: 2, scheduledDays: 2, due: EVENING + 2 * DAY });
      expect(answerCard(s, 4, EVENING, ctx, END)).toEqual(easy);
    }
  });

  it("Hard, Good and Easy of a review card are at least a day apart", () => {
    const s = { ...known(EVENING, 1), stability: 0.3, difficulty: 10 };
    const p = previewCard(s, EVENING, ctx, END);
    expect(p[3].scheduledDays).toBeGreaterThan(p[2].scheduledDays);
    expect(p[4].scheduledDays).toBeGreaterThan(p[3].scheduledDays);
  });

  it("a passed review is not given fewer days than it had when the memory allows them", () => {
    // Given 32 days for a memory of 30, answered again the same day: FSRS says 30.
    const s = { ...known(EVENING), scheduledDays: 32, lastReview: EVENING - MIN };
    const p = previewCard(s, EVENING, ctx, END);
    expect([2, 3, 4].map((r) => p[r as CardRating].scheduledDays)).toEqual([32, 33, 43]);
    // Far more days than the memory allows: FSRS decides.
    const long = { ...s, scheduledDays: 90 };
    expect(previewCard(long, EVENING, ctx, END)[2].scheduledDays).toBe(30);
  });

  it.each([
    ["Hard keeps 6 days", 0.95, 2, 10.79674438, 7.3749869, 6, 6],
    ["Good does not keep 5 days", 0.96, 3, 8.2956, 1, 5, 4],
  ] as const)(
    "the days a review had are compared with the interval before it is rounded: %s",
    (_, desiredRetention, rating, stability, difficulty, had, gives) => {
      const s = {
        ...known(EVENING),
        stability,
        difficulty,
        scheduledDays: had,
        lastReview: EVENING - MIN,
      };
      const c = ctxOf({ desiredRetention });
      expect(answerCard(s, rating, EVENING, c, END).scheduledDays).toBe(gives);
    },
  );

  it("the longest interval holds over the order", () => {
    const c = ctxOf({ maxInterval: 5 });
    const p = previewCard(known(EVENING), EVENING, c, END);
    expect([2, 3, 4].map((r) => p[r as CardRating].scheduledDays)).toEqual([5, 5, 5]);
    const one = previewCard(answer(undefined, 3, EVENING), EVENING, ctxOf({ maxInterval: 1 }), END);
    expect([one[3].scheduledDays, one[4].scheduledDays]).toEqual([1, 1]);
  });
});

describe("days count from 4:00 where the answer was given", () => {
  const at = (iso: string) => Date.parse(iso);
  const s = (lastReview: number): CardSchedule => ({
    ...known(lastReview + 5 * DAY, 5),
    lastReview,
  });
  const after = (days: number) =>
    plain.next_state({ stability: 5, difficulty: 5 }, days, 3).stability;

  it("23:30 to 01:30 is the same day, 01:30 to 20:00 the next", () => {
    const night = at("2026-06-01T23:30:00+02:00");
    const later = at("2026-06-02T01:30:00+02:00");
    const evening = at("2026-06-02T20:00:00+02:00");
    const dayEnd = at("2026-06-02T04:00:00+02:00");
    // Nothing here reads the clock of the device, so another time zone replays the same.
    expect(answerCard(s(night), 3, later, ctx, dayEnd).stability).toBeCloseTo(after(0), 6);
    const next = answerCard(s(later), 3, evening, ctx, dayEnd + DAY);
    expect(next.stability).toBeCloseTo(after(1), 6);
    expect(previewCard(s(later), evening, ctx, dayEnd + DAY)[3]).toEqual(next);
  });

  it("the preview of the buttons counts to the day's end it is given", () => {
    const last = at("2026-06-01T12:00:00Z");
    const now = last + 60 * MIN;
    for (const days of [0, 1, 2]) {
      const dayEnd = now + MIN + days * DAY;
      const p = previewCard(s(last), now, ctx, dayEnd);
      expect(p[3].stability).toBeCloseTo(after(days), 6);
      expect(p[1].due).toBe(days === 0 ? dayEnd : now + 10 * MIN);
      for (const r of RATINGS) expect(p[r]).toEqual(answerCard(s(last), r, now, ctx, dayEnd));
    }
  });

  it.each(["Europe/Amsterdam", "UTC", "America/New_York", "Pacific/Auckland"])(
    "without the day's end the UTC date counts, in %s too",
    (zone) => {
      vi.stubEnv("TZ", zone);
      onTestFinished(() => void vi.unstubAllEnvs());
      const night = at("2026-06-01T23:55:00Z");
      const later = at("2026-06-02T00:05:00Z");
      const evening = at("2026-06-02T23:59:00Z");
      expect(answerCard(s(night), 3, later, ctx).stability).toBeCloseTo(after(1), 6);
      expect(answerCard(s(later), 3, evening, ctx).stability).toBeCloseTo(after(0), 6);
      expect(previewCard(s(night), later, ctx)[3]).toEqual(answerCard(s(night), 3, later, ctx));
      // A step ends when it ends: no day of the person's is known that could end first.
      const missed = answerCard(s(night - DAY), 1, night, ctx);
      expect(missed.due).toBe(night + 10 * MIN);
    },
  );

  it("a replay gives what each answer gave where it was given", () => {
    const zones = ["+02:00", "-04:00", "+09:00"].map((z) => {
      const times = ["01T23:30", "02T01:30", "02T20:00"].map((t) => at(`2026-06-${t}:00${z}`));
      const ends = ["02", "02", "03"].map((d) => at(`2026-06-${d}T04:00:00${z}`));
      let live: CardSchedule | undefined;
      const reviews = times.map((t, i): CardReview => {
        live = answerCard(live, 3, t, ctx, ends[i]);
        return { cardId: 1, at: t, rating: 3, kind: "learn", durationMs: 0, notBefore: ends[i]! };
      });
      expect(replayReviews(reviews, ctx)).toEqual(live);
      return live!.stability;
    });
    expect(new Set(zones).size).toBe(1);
  });

  it("a clock that ran back counts no day", () => {
    const now = at("2026-06-02T20:00:00+02:00");
    const last = now + 3 * DAY;
    const dayEnd = at("2026-06-03T04:00:00+02:00");
    expect(answerCard(s(last), 3, now, ctx, dayEnd).stability).toBeCloseTo(after(0), 6);
  });
});

describe("cards saved before 0.5.4, whose step waited until the next day", () => {
  const dayEnd = nextStudyDayStart(EVENING);
  const next = new Date(2026, 5, 2, 20).getTime();
  /** As the old rule saved it: a step of minutes, due the next study day. */
  const old = (s: Partial<CardSchedule>): CardSchedule => ({
    ...known(EVENING),
    state: 1,
    scheduledDays: 0,
    lastReview: EVENING,
    due: dayEnd,
    ...s,
  });

  it.each([
    ["learning, first step", old({ stability: 7 })],
    ["learning, second step", old({ stability: 7, learningSteps: 1 })],
    ["relearning", old({ stability: 7, state: 3 })],
  ])("%s: Hard, Good and Easy give the FSRS days", (_, s) => {
    const p = previewCard(s, next, ctx);
    for (const r of [2, 3, 4] as const) {
      const memory = plain.next_state(s, 1, r);
      expect(p[r]).toMatchObject({ state: 2, learningSteps: 0, lapses: 0 });
      expect(p[r].stability).toBeCloseTo(memory.stability, 6);
      expect(answerCard(s, r, next, ctx)).toEqual(p[r]);
    }
    expect(p[2].scheduledDays).toBeGreaterThanOrEqual(7);
    expect(p[3].scheduledDays).toBeGreaterThan(p[2].scheduledDays);
    expect(p[4].scheduledDays).toBeGreaterThan(p[3].scheduledDays);
  });

  it("Again starts their steps again, as for any card in its steps", () => {
    expect(answer(old({ learningSteps: 1 }), 1, next)).toMatchObject({
      state: 1,
      learningSteps: 0,
      lapses: 0,
      due: next + MIN,
    });
    expect(answer(old({ state: 3 }), 1, next)).toMatchObject({
      state: 3,
      lapses: 0,
      due: next + 10 * MIN,
    });
  });
});

describe("previewCard", () => {
  it("asks FSRS once for the four buttons, also for a card the old rule kept waiting", () => {
    const repeat = vi.spyOn(FSRS.prototype, "repeat");
    try {
      previewCard(known(EVENING), EVENING, ctx, END);
      expect(repeat).toHaveBeenCalledTimes(1);
      const stuck = { ...known(EVENING), state: 1 as const, scheduledDays: 0 };
      previewCard(stuck, EVENING, ctx, END);
      expect(repeat).toHaveBeenCalledTimes(2);
    } finally {
      repeat.mockRestore();
    }
  });
});

describe("formatWait", () => {
  it("is minutes within the day and whole days after it", () => {
    expect(formatWait(EVENING + 10 * MIN, EVENING)).toBe("10m");
    expect(formatWait(nextStudyDayStart(EVENING), EVENING)).toBe("1d");
    expect(formatWait(nextStudyDayStart(EVENING) + 2 * DAY, EVENING)).toBe("3d");
    expect(formatWait(EVENING + 3 * DAY, EVENING)).toBe("3d");
  });
});
