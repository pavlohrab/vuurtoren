import { describe, expect, it } from "vitest";
import {
  type WeekLoad,
  balanceAnswers,
  balanceInterval,
  dailyLoad,
  intervalAt,
  mondayFirst,
  NORMAL_WEEK,
} from "./workload.js";

describe("balanceInterval", () => {
  const weekday = (d: number) => d % 7;
  it("keeps short intervals and picks the lightest day in the spread", () => {
    expect(balanceInterval(2, 1, 36500, () => 0, weekday)).toBe(2);
    // 20 days: the spread is 17–23; day 22 is the only empty one.
    const due = (d: number) => (d === 22 ? 0 : 10);
    expect(balanceInterval(20, 15, 36500, due, weekday)).toBe(22);
    // Equal load: the planned interval.
    expect(balanceInterval(20, 15, 36500, () => 5, weekday)).toBe(20);
  });

  it("weighs lighter days and avoids minimum days while it can", () => {
    // Weekday 6 (day 20) is a minimum day, weekday 0 (day 21) a reduced one.
    const week = [0.5, 1, 1, 1, 1, 1, 0] as const;
    const due = (d: number) => (d === 20 ? 0 : 3);
    expect(balanceInterval(20, 15, 36500, due, weekday, week)).not.toBe(20);
    // All minimum: still a day in the spread.
    const off = [0, 0, 0, 0, 0, 0, 0] as const;
    const d = balanceInterval(20, 15, 36500, () => 1, weekday, off);
    expect(d).toBeGreaterThanOrEqual(17);
    expect(d).toBeLessThanOrEqual(23);
    expect(NORMAL_WEEK).toHaveLength(7);
    expect(mondayFirst(0)).toBe(6);
    expect(mondayFirst(1)).toBe(0);
  });
});

describe("balanceAnswers", () => {
  const weekday = (d: number) => d % 7;

  it("keeps Easy a day after Good when the quiet days say otherwise", () => {
    // 9 is the empty day of both spreads.
    const due = (d: number) => (d === 9 ? 0 : 10);
    expect(balanceInterval(8, 5, 36500, due, weekday)).toBe(9);
    expect(balanceInterval(10, 5, 36500, due, weekday)).toBe(9);
    expect(balanceAnswers({ 2: 2, 3: 8, 4: 10 }, 5, 36500, due, weekday)).toEqual({
      2: 2,
      3: 9,
      4: 10,
    });
  });

  it("leaves a day for Easy under the longest interval", () => {
    const due = (d: number) => (d === 30 ? 0 : 10);
    expect(balanceAnswers({ 2: 30, 3: 30, 4: 30 }, 5, 30, due, weekday)).toEqual({
      2: 29,
      3: 29,
      4: 30,
    });
    // Under 3 days nothing moves, so there they share the last day.
    expect(balanceAnswers({ 2: 2, 3: 2, 4: 2 }, 1, 2, due, weekday)).toEqual({ 2: 2, 3: 2, 4: 2 });
  });

  it("gives only the answers that have days", () => {
    expect(balanceAnswers({ 4: 8 }, 0, 36500, () => 0, weekday)).toEqual({ 4: 8 });
  });

  it("random days, loads and weeks: Hard <= Good < Easy, each in its spread where it can be", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
    const shares = [0, 0.5, 1] as const;
    for (let i = 0; i < 20_000; i++) {
      const longest = i % 4 === 0 ? int(1, 60) : 36500;
      const hard = Math.min(longest, int(1, 60));
      const good = Math.min(longest, hard + int(1, 20));
      const easy = Math.min(longest, good + int(1, 30));
      const loads = Array.from({ length: 200 }, () => int(0, 12));
      const week = Array.from({ length: 7 }, () => shares[int(0, 2)]!) as unknown as WeekLoad;
      const elapsed = int(0, 80);
      const due = (d: number) => loads[d] ?? 0;
      const days = balanceAnswers(
        { 2: hard, 3: good, 4: easy },
        elapsed,
        longest,
        due,
        weekday,
        week,
      );
      const why = JSON.stringify({ hard, good, easy, longest, elapsed, days });
      expect(days[2]!, why).toBeLessThanOrEqual(days[3]!);
      if (longest > 2) expect(days[3]!, why).toBeLessThan(days[4]!);
      expect(days[4]!, why).toBeLessThanOrEqual(longest);
      for (const [r, planned] of [[2, hard] as const, [3, good] as const, [4, easy] as const])
        if (planned < 3) expect(days[r], why).toBe(planned);
      // The day itself changes only where the order or the longest interval asks for it.
      const own = balanceInterval(good, elapsed, longest, due, weekday, week);
      if (own >= days[2]! && own < longest) expect(days[3], why).toBe(own);
    }
  });
});

describe("workload estimate", () => {
  it("gives the stability at 90 % recall, longer intervals at lower recall", () => {
    expect(intervalAt(30, 0.9, 0.1542)).toBeCloseTo(30, 6);
    expect(intervalAt(30, 0.8, 0.1542)).toBeGreaterThan(30);
    expect(intervalAt(30, 0.95, 0.5)).toBeLessThan(30);
  });

  it("sums one review per interval", () => {
    expect(dailyLoad([10, 10], 0.9, 0.5, 36500)).toBeCloseTo(0.2, 6);
    // Higher target recall, more reviews.
    expect(dailyLoad([10, 40], 0.95, 0.5, 36500)).toBeGreaterThan(
      dailyLoad([10, 40], 0.9, 0.5, 36500),
    );
    // Never more than one a day per card, never beyond the maximum interval.
    expect(dailyLoad([0.1], 0.9, 0.5, 36500)).toBe(1);
    expect(dailyLoad([1e6], 0.9, 0.5, 100)).toBeCloseTo(0.01, 6);
  });
});
