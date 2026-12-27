import { MINUTES } from "@app/core";
import { describe, expect, it } from "vitest";
import { minutesStart, minutesText } from "./minutesText.js";

describe("the line under Minutes a day", () => {
  it("the kept texts, word for word", () => {
    expect(minutesText("A2", 20)).toBe(
      "If you study 20 minutes on 5 days a week, you reach the A2 goals in about 10 to 22 months. This is an estimate. If you save many words from outside your level, you reach the goals later, because you learn those words in the same minutes. Reading is not counted in the minutes.",
    );
    expect(minutesText("zero", 20)).toBe(
      "If you study 20 minutes on 5 days a week, you reach the A1 goals in about 4 to 11 months and the A2 goals in about 10 to 27 months. This is an estimate. If you save many words from outside your level, you reach the goals later, because you learn those words in the same minutes. Reading is not counted in the minutes.",
    );
    expect(minutesText("A2", 10)).toBe(
      "We have no good estimate of how long A2 takes at 10 minutes a day. Reading is not counted in the minutes.",
    );
    expect(minutesText("B1", 5)).toBe(
      "5 minutes a day helps you keep the words you know. Reading is not counted in the minutes.",
    );
  });

  it("every cell of the table", () => {
    const cells = (["zero", "A2", "B1"] as const).flatMap((s) =>
      MINUTES.map(
        (m) =>
          minutesText(s, m)
            .match(/\d+ to \d+/g)
            ?.join("|") ?? "-",
      ),
    );
    expect(cells).toEqual([
      ...[
        "-",
        "10 to 28",
        "6 to 16|15 to 39",
        "4 to 11|10 to 27",
        "2 to 6|6 to 16",
        "1 to 4|4 to 10",
      ],
      ...["-", "-", "15 to 31", "10 to 22", "7 to 14|14 to 32", "4 to 9|8 to 20"],
      ...["-", "-", "-", "-", "15 to 35", "9 to 21"],
    ]);
  });

  it("saved words are named only next to a number", () => {
    for (const s of ["zero", "A2", "B1", "B2"] as const)
      for (const m of MINUTES) {
        const line = minutesText(s, m);
        expect(line.includes("If you save many words")).toBe(/\d+ to \d+/.test(line));
      }
  });

  it("with no number, a start from zero hears about A1", () => {
    expect(minutesText("zero", 10)).toContain("the A1 goals in about 10 to 28 months.");
    expect(minutesText("B1", 20)).toBe(
      "We have no good estimate of how long B1 takes at 20 minutes a day. Reading is not counted in the minutes.",
    );
  });

  it("a start at B2 has no estimate at any step, and hears nothing about B1", () => {
    const none = (m: number) =>
      `We have no good estimate of how long B2 takes at ${m} minutes a day. Reading is not counted in the minutes.`;
    expect(MINUTES.map((m) => minutesText(minutesStart("B2"), m))).toEqual([
      "5 minutes a day helps you keep the words you know. Reading is not counted in the minutes.",
      ...[10, 15, 20, 30, 45].map(none),
    ]);
  });

  it("starts the estimate at the stop the learner starts at", () => {
    expect((["A1", "A2", "B1", "B2"] as const).map(minutesStart)).toEqual([
      "zero",
      "A2",
      "B1",
      "B2",
    ]);
  });
});
