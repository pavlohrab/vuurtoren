/** M5 (review 3 Dec): the word sheet listens to how fast it is flicked, not only how far. */
import { describe, expect, it } from "vitest";
import { sheetAfterDrag } from "./useBottomSheet.js";

describe("letting go of the word sheet", () => {
  it("a long drag decides, a short slow one springs back", () => {
    expect(sheetAfterDrag("peek", 80, 0.1)).toBe("close");
    expect(sheetAfterDrag("peek", -80, -0.1)).toBe("full");
    expect(sheetAfterDrag("full", 80, 0.1)).toBe("peek");
    expect(sheetAfterDrag("peek", 30, 0.1)).toBe("stay");
  });

  it("a quick short flick down closes the peek, as a long drag does", () => {
    expect(sheetAfterDrag("peek", 40, 0.9)).toBe("close");
    expect(sheetAfterDrag("full", 40, 0.9)).toBe("peek");
  });

  it("a quick short flick up opens the details", () => {
    expect(sheetAfterDrag("peek", -40, -0.9)).toBe("full");
  });

  it("a flick against the drag is not a decision (moved down, flicked back up)", () => {
    expect(sheetAfterDrag("peek", 30, -0.9)).toBe("stay");
  });
});
