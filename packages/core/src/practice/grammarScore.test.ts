import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import {
  MASTERY_KEEP,
  MASTERY_MIN,
  MASTERY_SHARE,
  MASTERY_WINDOW,
  REFRESH_DAYS,
  REFRESH_PASS,
  topicScore,
  type TopicAnswer,
} from "./grammarScore.js";

const MIN = 60_000;
const DAY = 86_400_000;
// Local time, and no DST change in the 40 days after either date (studyDayStart is local).
const NOW = new Date(2026, 5, 15, 12).getTime();
const DAY0 = new Date(2026, 4, 4, 10).getTime();

/** n answers one minute apart from `start`. */
function times(n: number, correct: boolean, start: number): TopicAnswer[] {
  return Array.from({ length: n }, (_, i) => ({ correct, at: start + i * MIN }));
}

/** One list of answers one minute apart from NOW - 7 days, in the order given. */
function seq(...runs: [n: number, correct: boolean][]): TopicAnswer[] {
  const out: TopicAnswer[] = [];
  for (const [n, correct] of runs) out.push(...times(n, correct, NOW - 7 * DAY + out.length * MIN));
  return out;
}

describe("topicScore", () => {
  it("has the spec's numbers", () => {
    expect([
      MASTERY_MIN,
      MASTERY_WINDOW,
      MASTERY_SHARE,
      MASTERY_KEEP,
      REFRESH_DAYS,
      REFRESH_PASS,
    ]).toEqual([10, 20, 0.8, 0.7, 30, 0.75]);
  });
  it("not met with no answers", () => expect(topicScore([], NOW).state).toBe("not-met"));
  it("in progress before 10 answers, even all right", () => {
    expect(topicScore(seq([9, true]), NOW)).toMatchObject({
      state: "in-progress",
      answers: 9,
      right: 9,
    });
  });
  it("mastered at 10 answers and 80%", () => {
    expect(topicScore(seq([8, true], [2, false]), NOW).state).toBe("mastered");
    expect(topicScore(seq([7, true], [3, false]), NOW).state).toBe("in-progress");
  });
  it("11 of the last 16 is 69% and in progress", () => {
    expect(topicScore(seq([5, false], [11, true]), NOW)).toMatchObject({
      window: 16,
      right: 11,
      percent: 69,
      state: "in-progress",
    });
  });
  // 4 wrong then 16 right: 16 of 20, Mastered
  it("mastered at 75% stays mastered", () => {
    expect(topicScore(seq([4, false], [16, true], [5, false]), NOW)).toMatchObject({
      window: 20,
      right: 15,
      state: "mastered",
    });
  });
  it("below 70% is in progress", () => {
    expect(topicScore(seq([4, false], [16, true], [7, false]), NOW)).toMatchObject({
      right: 13,
      state: "in-progress",
    });
  });
  it("back to mastered needs 80% again", () => {
    expect(topicScore(seq([4, false], [16, true], [7, false], [15, true]), NOW)).toMatchObject({
      right: 15,
      state: "in-progress",
    });
    expect(topicScore(seq([4, false], [16, true], [7, false], [16, true]), NOW)).toMatchObject({
      right: 16,
      state: "mastered",
    });
  });
  it("refresh is due 30 days after the last answer", () => {
    const s = topicScore(times(20, true, DAY0), DAY0 + 30 * DAY);
    expect([s.refreshDue, s.refreshOn]).toEqual([true, studyDayStart(DAY0 + 30 * DAY)]);
    expect(topicScore(times(20, true, DAY0), DAY0 + 29 * DAY).refreshDue).toBe(false);
  });
  it("a refresh passes at 6 of 8 and fails at 5 of 8", () => {
    const at = DAY0 + 31 * DAY;
    expect(
      topicScore(
        [...times(20, true, DAY0), ...times(6, true, at), ...times(2, false, at + 10 * MIN)],
        at + DAY,
      ).state,
    ).toBe("mastered");
    expect(
      topicScore(
        [...times(20, true, DAY0), ...times(5, true, at), ...times(3, false, at + 10 * MIN)],
        at + DAY,
      ),
    ).toMatchObject({ state: "in-progress", answers: 8, right: 5 });
  });
  it("a refresh of 4 answers passes at 3", () => {
    const at = DAY0 + 31 * DAY;
    expect(
      topicScore(
        [...times(20, true, DAY0), ...times(3, true, at), ...times(1, false, at + 10 * MIN)],
        at + DAY,
      ).state,
    ).toBe("mastered");
  });

  // Fields the brief defines that the cases above leave open.
  it("reports the last answer, the refresh date and the in-progress start", () => {
    const none = topicScore([], NOW);
    expect(none).toMatchObject({ answers: 0, window: 0, right: 0, percent: 0, lastAt: null });
    expect([none.refreshDue, none.refreshOn, none.inProgressSince]).toEqual([false, null, null]);

    const learning = seq([9, true]);
    expect(topicScore(learning, NOW)).toMatchObject({
      lastAt: learning[8]!.at,
      refreshDue: false,
      refreshOn: null,
      inProgressSince: learning[0]!.at,
    });

    const mastered = times(20, true, DAY0);
    expect(topicScore(mastered, DAY0 + DAY)).toMatchObject({
      percent: 100,
      refreshOn: studyDayStart(mastered[19]!.at + 30 * DAY),
      inProgressSince: null,
    });
  });
  it("a failed refresh restarts the window at its first answer", () => {
    const at = DAY0 + 31 * DAY;
    const s = topicScore(
      [...times(20, true, DAY0), ...times(5, true, at), ...times(3, false, at + 10 * MIN)],
      at + DAY,
    );
    expect([s.inProgressSince, s.refreshOn, s.refreshDue]).toEqual([at, null, false]);
  });
  it("a passed refresh is over after its day", () => {
    const at = DAY0 + 31 * DAY;
    expect(
      topicScore(
        [...times(20, true, DAY0), ...times(8, true, at), ...times(3, false, at + DAY)],
        at + 2 * DAY,
      ),
    ).toMatchObject({ state: "mastered", window: 20, right: 17 });
  });
  it("a failed refresh is over after its day", () => {
    const at = DAY0 + 31 * DAY;
    expect(
      topicScore(
        [
          ...times(20, true, DAY0),
          ...times(5, true, at),
          ...times(3, false, at + 10 * MIN),
          ...times(7, true, at + DAY),
        ],
        at + 2 * DAY,
      ),
    ).toMatchObject({ state: "mastered", answers: 15, window: 15, right: 12 });
  });
  it("judges a refresh on the answers so far during its day", () => {
    const at = DAY0 + 31 * DAY;
    const first = [...times(20, true, DAY0), ...times(1, false, at)];
    expect(topicScore(first, at + MIN)).toMatchObject({ state: "in-progress", answers: 1 });
    expect(topicScore([...first, ...times(3, true, at + MIN)], at + 5 * MIN)).toMatchObject({
      state: "mastered",
      answers: 24,
    });
  });
  it("walks the answers in time order, whatever order they come in", () => {
    const list = seq([4, false], [16, true], [5, false]);
    expect(topicScore([...list].reverse(), NOW)).toEqual(topicScore(list, NOW));
  });
});
