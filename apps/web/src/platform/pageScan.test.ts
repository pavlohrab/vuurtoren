import { describe, expect, it } from "vitest";
import { scanUnavailableLine } from "./pageScan.js";

describe("scanUnavailableLine", () => {
  it("the unavailable line offers a photo only when photos can be read", () => {
    expect(scanUnavailableLine("module", true)).toBe(
      "Google's scanner could not be downloaded. You can take a photo instead.",
    );
    expect(scanUnavailableLine("module", false)).toBe("Google's scanner could not be downloaded.");
    expect(scanUnavailableLine("no-play-services", false)).toBe(
      "Scanning needs Google Play services.",
    );
    expect(scanUnavailableLine("unsupported", false)).toBe(
      "This phone can't run Google's scanner.",
    );
  });
});
