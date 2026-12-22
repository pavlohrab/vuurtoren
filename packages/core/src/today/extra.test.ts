import { describe, expect, it } from "vitest";
import { studyDayStart } from "../native/text.js";
import { topicScore, type TopicAnswer } from "../practice/grammarScore.js";
import { createRng } from "../practice/rng.js";
import {
  extraItems,
  grammarNeed,
  grammarTopicOrder,
  metExtra,
  metNeed,
  mistakesExtra,
  mistakesNeed,
  pickExtra,
  type StopTopic,
  type Tap,
} from "./extra.js";
import type { ExtraKind } from "./types.js";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
// A Thursday noon; local time, with no DST change in the 61 days before it.
const NOW = new Date(2026, 5, 18, 12).getTime();
const TODAY = studyDayStart(NOW);
const MONDAY_START = studyDayStart(new Date(2026, 5, 15, 12).getTime());
const WEEK_START = MONDAY_START;

const keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}`);

/** n taps of distinct keys in one text, one hour apart, the first one the newest. */
const tapsOf = (textId: string, n: number): Tap[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `${textId}-${i}`,
    textId,
    at: NOW - (i + 1) * HOUR,
  }));

/** A practicable topic with `answers` answers, the last one at `lastAt`. */
function topic(id: string, answers: number, correct: boolean, lastAt: number): StopTopic {
  const list: TopicAnswer[] = Array.from({ length: answers }, (_, i) => ({
    correct,
    at: lastAt - i * MIN,
  }));
  return { id, practicable: true, score: topicScore(list, NOW) };
}
const inProgress = (id: string, answers: number) => topic(id, answers, false, NOW - DAY);
const masteredIdle = (id: string, days: number) => topic(id, 20, true, NOW - days * DAY);
const notMet = (id: string) => topic(id, 0, false, NOW);

const g = {
  kind: "grammar",
  pile: 8,
  score: grammarNeed({ refreshDue: false, stuckWeek: false }),
  topic: "separable-verbs",
} as const;
const met = { kind: "met", pile: 7, score: metNeed(7, 2), keys: keys(7) } as const;
const mis = { kind: "mistakes", pile: 6, score: mistakesNeed(6), keys: keys(6) } as const;
const o = (recent: (ExtraKind | null)[], extra = {}) => ({
  heavy: false,
  stopHasTopicsLeft: true,
  stop: "A2" as const,
  today: TODAY,
  recent: recent.map((kind, i) => ({ day: TODAY - (i + 1) * DAY, kind })),
  ...extra,
});

describe("need scores", () => {
  it("has the spec's numbers", () => {
    expect(grammarNeed({ refreshDue: false, stuckWeek: false })).toBe(1);
    expect(grammarNeed({ refreshDue: true, stuckWeek: true })).toBe(4);
    expect(metNeed(7, 2)).toBeCloseTo(0.7 + 2 / 7);
    expect(metNeed(30, 30)).toBe(4);
    expect(mistakesNeed(6)).toBeCloseTo(1.1);
    expect(mistakesNeed(30)).toBe(2.5);
  });
});

describe("pickExtra", () => {
  it("never yesterday's kind", () =>
    expect(pickExtra([g, met], o(["met"]), createRng(1))?.kind).toBe("grammar"));
  it("yesterday's met or mistakes leave nothing when no other kind is ready", () => {
    expect(pickExtra([met], o(["met"]), createRng(1))).toBeNull();
    expect(pickExtra([mis], o(["mistakes"]), createRng(1))).toBeNull();
  });
  it("a fifth extra 6 days ago still counts toward the 5", () => {
    expect(
      pickExtra(
        [g, met, mis],
        o(["met", "grammar", "mistakes", "grammar", null, "met"]),
        createRng(1),
      ),
    ).toBeNull();
  });
  it("fewer than 5 is no candidate, also for grammar", () => {
    expect(
      pickExtra([{ ...met, pile: 4 }], o([], { stopHasTopicsLeft: false }), createRng(1)),
    ).toBeNull();
    expect(pickExtra([{ ...g, pile: 4 }], o([]), createRng(1))).toBeNull();
  });
  it("grammar twice a week wins when behind", () => {
    expect(
      pickExtra([g, met, mis], o(["met", "mistakes", null, "met", "mistakes", null]), createRng(9))
        ?.kind,
    ).toBe("grammar");
  });
  it("at most 5 extras in 7 days", () => {
    expect(
      pickExtra(
        [g, met, mis],
        o(["met", "grammar", "mistakes", "grammar", "met", null]),
        createRng(1),
      ),
    ).toBeNull();
  });
  it("at the B1 stop grammar at least 5 times in any 7 days, rule 3 lifted for grammar", () => {
    const days = ["grammar", null, "grammar", "grammar", null, "grammar"] as const;
    expect(pickExtra([g, met], o([...days], { stop: "B1" }), createRng(1))?.kind).toBe("grammar");
    expect(pickExtra([g, met], o([...days], { stop: "A2" }), createRng(1))?.kind).toBe("met");
  });
  it("heavy day: no extra, unless a pile is above 20", () => {
    expect(pickExtra([g, met, mis], o([], { heavy: true }), createRng(1))).toBeNull();
    expect(
      pickExtra(
        [g, met, { ...mis, pile: 23, keys: keys(23) }],
        o([], { heavy: true }),
        createRng(1),
      )?.kind,
    ).toBe("mistakes");
  });
  it("on a heavy day the larger of two piles above 20", () => {
    const cands = [
      { ...met, pile: 25, keys: keys(25) },
      { ...mis, pile: 23, keys: keys(23) },
    ];
    expect(pickExtra(cands, o([], { heavy: true }), createRng(1))?.kind).toBe("met");
  });
  it("counts the 6 days before today by their date, not by their place in the list", () => {
    const at = (days: number, kind: ExtraKind) => ({ day: TODAY - days * DAY, kind });
    const old = [at(2, "met"), at(3, "met"), at(4, "met"), at(5, "met"), at(7, "met")];
    expect(pickExtra([mis], { ...o([]), recent: old }, createRng(1))?.kind).toBe("mistakes");
    // The newest plan is two days old, so no kind is yesterday's.
    expect(pickExtra([met], { ...o([]), recent: [at(2, "met")] }, createRng(1))?.kind).toBe("met");
  });
  it("close scores take turns over seeds", () => {
    const kinds = new Set(
      Array.from(
        { length: 40 },
        (_, s) =>
          pickExtra(
            [
              { ...met, score: 1 },
              { ...mis, score: 1.05 },
            ],
            o([], { stopHasTopicsLeft: false }),
            createRng(s),
          )?.kind,
      ),
    );
    expect(kinds).toEqual(new Set(["met", "mistakes"]));
  });
});

describe("extraItems", () => {
  it("extra sizes: grammar 8 or what it builds, met 7, a pile of 23 gives 10", () => {
    expect([
      extraItems(g).length,
      extraItems({ ...g, pile: 6 }).length,
      extraItems(met).length,
      extraItems({ ...mis, pile: 23, keys: keys(23) }).length,
    ]).toEqual([8, 6, 7, 10]);
  });
  it("a grammar extra holds at most 8", () => {
    expect(extraItems({ ...g, pile: 12 })).toHaveLength(8);
  });
  it("names each item by its kind", () => {
    expect([extraItems(g)[7], extraItems(met)[0], extraItems(mis)[0]]).toEqual([
      "g:separable-verbs:7",
      "m:k0",
      "e:k0",
    ]);
  });
});

describe("grammarTopicOrder", () => {
  it("a topic unanswered for 60 days goes ahead of an In progress topic", () => {
    expect(grammarTopicOrder([inProgress("b", 12), masteredIdle("c", 61)], NOW)[0]!.topic).toBe(
      "c",
    );
    expect(
      grammarTopicOrder([inProgress("b", 12), masteredIdle("c", 59)], NOW).map((t) => t.topic),
    ).toEqual(["b"]);
  });
  it("an open stop topic wins over a due refresh", () => {
    expect(
      grammarTopicOrder([masteredIdle("c", 31), inProgress("b", 12)], NOW).map((t) => t.topic),
    ).toEqual(["b"]);
  });
  it("a refresh when every topic is mastered", () => {
    expect(grammarTopicOrder([masteredIdle("a", 10), masteredIdle("c", 31)], NOW)).toEqual([
      { topic: "c", refreshDue: true, stuckWeek: false },
    ]);
  });
  it("lists idle topics, then In progress by answers, then Not met in list order", () => {
    const topics = [
      notMet("n1"),
      inProgress("few", 3),
      masteredIdle("idle", 61),
      notMet("n2"),
      inProgress("many", 9),
      masteredIdle("idler", 70),
    ];
    expect(grammarTopicOrder(topics, NOW).map((t) => t.topic)).toEqual([
      "idler",
      "idle",
      "many",
      "few",
      "n1",
      "n2",
    ]);
  });
  it("stuck once In progress for 7 days", () => {
    const order = grammarTopicOrder(
      [topic("old", 3, false, NOW - 7 * DAY), topic("new", 2, false, NOW - 6 * DAY)],
      NOW,
    );
    expect(order.map((t) => [t.topic, t.stuckWeek])).toEqual([
      ["old", true],
      ["new", false],
    ]);
  });
  it("a topic without exercises is never in the order", () => {
    expect(
      grammarTopicOrder(
        [{ ...notMet("prepositions"), practicable: false }, notMet("separable-verbs")],
        NOW,
      ).map((t) => t.topic),
    ).toEqual(["separable-verbs"]);
  });
});

describe("metExtra and mistakesExtra", () => {
  it("met and mistakes skip keys in steps 1 and 2", () => {
    const taps = tapsOf("t1", 7);
    expect(metExtra(taps, new Set(), new Set(taps.slice(0, 3).map((t) => t.key)), NOW)).toBeNull();
    expect(metExtra([...taps, ...tapsOf("t2", 6)], new Set(), new Set(), NOW)).toMatchObject({
      textId: "t1",
      pile: 7,
    });
    const misses = keys(6).map((key, i) => ({ key, at: NOW - (i + 1) * HOUR }));
    expect(mistakesExtra(misses, new Set(keys(6).slice(0, 2)), WEEK_START)).toBeNull();
    expect(
      mistakesExtra([...misses, { key: "oud", at: NOW - 8 * DAY }], new Set(), WEEK_START),
    ).toMatchObject({ pile: 6 });
  });
  it("met: each word once, newest tap first, never a practiced one, scored by the oldest tap", () => {
    const taps = tapsOf("t1", 7);
    // A second, older tap of the newest word.
    const again = { ...taps[0]!, at: NOW - 3 * DAY };
    const c = metExtra([again, ...[...taps].reverse()], new Set(["t1-6"]), new Set(), NOW);
    expect(c).toEqual({
      kind: "met",
      textId: "t1",
      pile: 6,
      score: metNeed(6, 3),
      keys: ["t1-0", "t1-1", "t1-2", "t1-3", "t1-4", "t1-5"],
    });
  });
  it("met: a tap later than `now` has no age", () => {
    // The plan passes the day start, so a tap of this morning is ahead of it.
    expect(metExtra(tapsOf("t1", 6), new Set(), new Set(), TODAY)!.score).toBe(metNeed(6, 0));
  });
  it("mistakes: each word once, newest miss first", () => {
    const misses = keys(6).map((key, i) => ({ key, at: NOW - (i + 2) * HOUR }));
    const c = mistakesExtra([...misses, { key: "k5", at: NOW - HOUR }], new Set(), WEEK_START);
    expect(c).toEqual({
      kind: "mistakes",
      pile: 6,
      score: mistakesNeed(6),
      keys: ["k5", "k0", "k1", "k2", "k3", "k4"],
    });
  });
  it("the mistakes pile counts this calendar week only", () => {
    const sunday = keys(6).map((key, i) => ({ key, at: MONDAY_START - (i + 1) * HOUR }));
    expect(mistakesExtra(sunday, new Set(), MONDAY_START)).toBeNull();
  });
});
