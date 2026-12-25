import { beforeEach, describe, expect, it } from "vitest";
import { bandWaits, takeBand } from "./bands.js";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
beforeEach(() => localStorage.clear());

describe("the band of a finished text", () => {
  it("unrolls once, also after a restart", () => {
    expect(bandWaits("a", NOW - 1000, NOW)).toBe(true);
    expect(takeBand("a", NOW - 1000, NOW)).toBe(true);
    // Only localStorage is left after a restart: bands.ts keeps the ids there.
    expect(bandWaits("a", NOW - 1000, NOW + 5000)).toBe(false);
    expect(takeBand("a", NOW - 1000, NOW + 5000)).toBe(false);
  });

  it("two covers of one text in sight together unroll together", () => {
    expect(takeBand("b", NOW, NOW)).toBe(true);
    expect(takeBand("b", NOW, NOW + 50)).toBe(true);
  });

  it("a text finished long ago has its band", () => {
    expect(bandWaits("a", NOW - 8 * DAY, NOW)).toBe(false);
    expect(bandWaits("a", undefined, NOW)).toBe(false);
  });

  it("keeps no text longer than it needs to", () => {
    takeBand("old", NOW, NOW);
    takeBand("new", NOW + 8 * DAY, NOW + 8 * DAY);
    expect(JSON.stringify({ ...localStorage })).not.toContain("old");
  });
});
