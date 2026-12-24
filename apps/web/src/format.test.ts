import { describe, expect, it } from "vitest";
import { plural, relativeTime, shortDay } from "./format.js";

describe("relativeTime", () => {
  const now = new Date(2026, 10, 19, 12, 0).getTime();
  it("says recent moments in words and older ones as a date", () => {
    expect(relativeTime(now - 10_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5 minutes ago");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3 hours ago");
    expect(relativeTime(now - 30 * 86_400_000, now)).toBe("20 Oct");
  });
});

describe("shortDay", () => {
  it("writes September in three letters, as every other month", () => {
    expect(shortDay(new Date(2026, 8, 28))).toBe("28 Sep");
    expect(shortDay(new Date(2026, 8, 28), true)).toBe("28 Sep 2026");
    expect(shortDay(new Date(2026, 4, 3).getTime())).toBe("3 May");
    const later = new Date(2026, 10, 19).getTime();
    expect(relativeTime(new Date(2026, 8, 28).getTime(), later)).toBe("28 Sep");
  });
});

describe("plural", () => {
  it("plural formats big numbers", () => expect(plural(1234, "word")).toBe("1,234 words"));
});
