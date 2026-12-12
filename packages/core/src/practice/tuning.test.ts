import { describe, expect, it } from "vitest";
import { tuningDue } from "../native/training.js";
import { practiceParamsKey, practiceTrainingSequences } from "./tuning.js";

const DAY = 86_400_000;
// 12:00 UTC, well inside a study day for a learner at UTC.
const T0 = Date.UTC(2026, 0, 5, 12);

describe("practice training sequences", () => {
  it("makes one sequence per word for the skill asked, in study days", () => {
    const seqs = practiceTrainingSequences(
      [
        { key: "huis", skill: "recall", grade: "good", at: T0 + 2 * DAY },
        { key: "huis", skill: "recall", grade: "again", at: T0 },
        { key: "huis", skill: "recall", grade: "hard", at: T0 + 60_000 },
        { key: "huis", skill: "gender", grade: "easy", at: T0 + DAY },
        { key: "boom", skill: "recall", grade: "easy", at: T0 + DAY },
      ],
      "recall",
      0,
    );
    expect(seqs).toEqual([
      { ratings: [1, 2, 3], deltaDays: [0, 0, 2] },
      { ratings: [4], deltaDays: [0] },
    ]);
  });
});

describe("practice parameters key", () => {
  it("names the language and the skill", () => {
    expect(practiceParamsKey("nl", "gender")).toBe("nl:practice:gender");
  });
});

describe("when to tune", () => {
  const rec = { reviews: 380, at: T0, historySize: 450 };

  it("first tunes at 400 answers", () => {
    expect(tuningDue(null, 399, T0)).toBe(false);
    expect(tuningDue(null, 400, T0)).toBe(true);
  });

  it("then after 500 new answers or 30 days with new answers, not within a day", () => {
    expect(tuningDue(rec, 949, T0 + 2 * DAY)).toBe(false);
    expect(tuningDue(rec, 950, T0 + 2 * DAY)).toBe(true);
    expect(tuningDue(rec, 950, T0 + DAY / 2)).toBe(false);
    expect(tuningDue(rec, 451, T0 + 29 * DAY)).toBe(false);
    expect(tuningDue(rec, 451, T0 + 30 * DAY)).toBe(true);
    expect(tuningDue(rec, 450, T0 + 60 * DAY)).toBe(false);
  });

  it("a record that never trained counts as not tuned yet", () => {
    expect(tuningDue({ reviews: 0, at: T0 }, 399, T0 + 2 * DAY)).toBe(false);
    expect(tuningDue({ reviews: 0, at: T0 }, 400, T0 + 2 * DAY)).toBe(true);
  });
});
