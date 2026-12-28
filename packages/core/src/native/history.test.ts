import { describe, expect, it, vi } from "vitest";
import { DEFAULT_FSRS_PARAMS, answerCard, formatInterval } from "./schedule.js";
import { reviewHistory } from "./history.js";
import { nextStudyDayStart } from "./text.js";
import { type CardReview, type CardSchedule, DEFAULT_DECK_OPTIONS } from "./types.js";

const DAY = 86_400_000;
const T = Date.UTC(2026, 10, 1, 12);
const ctx = { options: DEFAULT_DECK_OPTIONS, params: [] as number[], fuzz: false };

describe("reviewHistory", () => {
  it("lists the latest answers newest first with the interval each gave", () => {
    const reviews = [
      { cardId: 1, at: T, rating: 3 as const, kind: "learn" as const, durationMs: 0 },
      { cardId: 1, at: T + 600_000, rating: 3 as const, kind: "learn" as const, durationMs: 0 },
      { cardId: 1, at: T + 2 * DAY, rating: 0 as const, kind: "manual" as const, durationMs: 0 },
      { cardId: 1, at: T + 3 * DAY, rating: 1 as const, kind: "review" as const, durationMs: 0 },
    ];
    // The last answer shows the due date the card really got.
    const current = {
      ...answerCard(undefined, 1, T + 3 * DAY, ctx),
      due: T + 3 * DAY + 5 * 60_000,
    };
    const h = reviewHistory([{ reviews, schedule: current, options: DEFAULT_DECK_OPTIONS }], []);
    expect(h.map((r) => r.rating)).toEqual([1, 3, 3]);
    expect(h[0]!.interval).toBe("5m");
    expect(h[2]!.interval).toBe("10m");
    const first = answerCard(answerCard(undefined, 3, T, ctx), 3, T + 600_000, ctx);
    expect(h[1]!.interval).toBe(formatInterval(first.due - (T + 600_000)));
    expect(reviewHistory([{ reviews, options: DEFAULT_DECK_OPTIONS }], [], 2)).toHaveLength(2);
  });

  it("shows the wait each answer really gave when the next answer kept the card", () => {
    const at = new Date(2026, 10, 1, 20).getTime();
    const morning = new Date(2026, 10, 2, 9).getTime();
    const step = answerCard(undefined, 3, at, ctx);
    const answered = (t: number) => ({
      cardId: 1,
      at: t,
      rating: 3 as const,
      kind: "learn" as const,
      durationMs: 0,
      notBefore: nextStudyDayStart(t),
    });
    const shown = (before: CardSchedule | undefined, then: number) =>
      reviewHistory(
        [
          {
            reviews: [answered(at), { ...answered(then), ...(before ? { before } : {}) }],
            options: DEFAULT_DECK_OPTIONS,
          },
        ],
        [],
      )[1]!.interval;
    // Before 0.5.4 the step waited until the next study day.
    expect(shown({ ...step, due: nextStudyDayStart(at) }, morning)).toBe("1d");
    expect(shown(step, step.due)).toBe("10m");
    // Not known for a card from before a merge: the steps as they are now.
    expect(shown(undefined, morning)).toBe("10m");
  });

  it("goes on from the card as it was before an answer", () => {
    const at = new Date(2026, 10, 1, 20).getTime();
    const marked = {
      ...answerCard(undefined, 4, at - 40 * DAY, ctx),
      stability: 28,
      scheduledDays: 28,
      lastReview: at - 28 * DAY,
      due: at,
    };
    const review = { cardId: 1, at, rating: 3 as const, kind: "review" as const, durationMs: 0 };
    const [h] = reviewHistory(
      [{ reviews: [{ ...review, before: marked }], options: DEFAULT_DECK_OPTIONS }],
      [],
    );
    expect(h!.interval).toBe(formatInterval(answerCard(marked, 3, at, ctx).due - at));
  });

  it("an answer that does not say where it was given shows the same wait in every time zone", () => {
    const at = Date.UTC(2026, 5, 1, 23, 55);
    const waits = ["Europe/Amsterdam", "UTC", "America/New_York", "Pacific/Auckland"].map(
      (zone) => {
        vi.stubEnv("TZ", zone);
        const missed: CardReview = { cardId: 1, at, rating: 1, kind: "learn", durationMs: 0 };
        const good: CardReview = { ...missed, at: at + 4 * 3_600_000, rating: 4 };
        return reviewHistory(
          [{ reviews: [missed, good], options: DEFAULT_DECK_OPTIONS }],
          DEFAULT_FSRS_PARAMS,
        ).map((r) => r.interval);
      },
    );
    vi.unstubAllEnvs();
    expect(new Set(waits.map(String)).size).toBe(1);
    expect(waits[0]![1]).toBe("1m");
  });
});
