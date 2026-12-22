import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { metExtra, mistakesExtra, type Tap } from "./extra.js";

const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday noon; local time.
const NOW = new Date(2026, 5, 18, 12).getTime();
const MONDAY_START = studyDayStart(new Date(2026, 5, 15, 12).getTime());
const WEEK_START = MONDAY_START;

const keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);

/** n taps of distinct keys in one text, one hour apart, the first one the newest. */
const tapsOf = (textId: string, n: number): Tap[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${textId}-${i}`,
    textId,
    at: NOW - (i + 1) * HOUR,
  }));

describe("metExtra and mistakesExtra", () => {
  it("met and mistakes skip keys in the plan", () => {
    const taps = tapsOf("t1", 7);
    expect(metExtra(taps, new Set(), new Set(taps.slice(0, 3).map((t) => t.key)))).toBeNull();
    expect(metExtra([...taps, ...tapsOf("t2", 6)], new Set(), new Set())).toEqual({
      textId: "t1",
      keys: taps.map((t) => t.key),
    });
    const misses = keys(6).map((key, i) => ({ key, at: NOW - (i + 1) * HOUR }));
    expect(mistakesExtra(misses, new Set(keys(6).slice(0, 2)), WEEK_START)).toBeNull();
    expect(
      mistakesExtra([...misses, { key: "oud", at: NOW - 8 * DAY }], new Set(), WEEK_START),
    ).toEqual({ keys: keys(6) });
  });
  it("met: each word once, newest tap first, never a practiced one", () => {
    const taps = tapsOf("t1", 7);
    // A second, older tap of the newest word.
    const again = { ...taps[0]!, at: NOW - 3 * DAY };
    const c = metExtra([again, ...[...taps].reverse()], new Set(["t1-6"]), new Set());
    expect(c).toEqual({
      textId: "t1",
      keys: ["t1-0", "t1-1", "t1-2", "t1-3", "t1-4", "t1-5"],
    });
  });
  it("mistakes: each word once, newest miss first", () => {
    const misses = keys(6).map((key, i) => ({ key, at: NOW - (i + 2) * HOUR }));
    const c = mistakesExtra([...misses, { key: "k5", at: NOW - HOUR }], new Set(), WEEK_START);
    expect(c).toEqual({
      keys: ["k5", "k0", "k1", "k2", "k3", "k4"],
    });
  });
  it("the mistakes pile counts this calendar week only", () => {
    const sunday = keys(6).map((key, i) => ({ key, at: MONDAY_START - (i + 1) * HOUR }));
    expect(mistakesExtra(sunday, new Set(), MONDAY_START)).toBeNull();
  });
});
