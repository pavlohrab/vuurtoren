import { describe, expect, it } from "vitest";
import { emptyPagesLine } from "./NoTextFound.js";

describe("emptyPagesLine", () => {
  it("names the pages where no text was found", () => {
    expect(emptyPagesLine([])).toBeNull();
    expect(emptyPagesLine([2])).toBe("No text was found on page 2.");
    expect(emptyPagesLine([2, 4])).toBe("No text was found on pages 2 and 4.");
    expect(emptyPagesLine([2, 4, 5])).toBe("No text was found on pages 2, 4 and 5.");
  });
});
