import { describe, expect, it } from "vitest";
import { boldRange, stripHtml, studyDayStart } from "./text.js";

describe("text helpers", () => {
  it("starts the study day at 4:00", () => {
    const d = new Date(2026, 5, 2, 3, 0).getTime();
    expect(new Date(studyDayStart(d)).getDate()).toBe(1);
    expect(new Date(studyDayStart(d + 2 * 3600_000)).getHours()).toBe(4);
  });

  it("strips tags and non-breaking spaces", () => {
    expect(stripHtml("<b>huis</b>&nbsp;x ")).toBe("huis x ");
  });

  it("finds the bold word of a sentence field in its plain text", () => {
    const at = boldRange("Ik ga met de <b>fiets</b>.", "Ik ga met de fiets.");
    expect(at).toEqual([13, 18]);
    expect(boldRange("Ik ga met de fiets.", "Ik ga met de fiets.")).toBeUndefined();
    // The note has another sentence than the field.
    expect(boldRange("De <b>fiets</b>.", "Mijn fiets is weg.")).toBeUndefined();
  });
});
