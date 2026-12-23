import { describe, expect, it } from "vitest";
import { noteToShow } from "./libraryNotes.js";

describe("noteToShow", () => {
  it("one card at a time, the update first", () => {
    expect(noteToShow({ update: true, support: true, updateClosedNow: false })).toBe("update");
    expect(noteToShow({ update: false, support: true, updateClosedNow: false })).toBe("support");
    expect(noteToShow({ update: false, support: false, updateClosedNow: false })).toBeNull();
  });

  it("support waits until the next start", () => {
    expect(noteToShow({ update: false, support: true, updateClosedNow: true })).toBeNull();
  });
});
