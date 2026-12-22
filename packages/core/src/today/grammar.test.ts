import { describe, expect, it } from "vitest";
import { topicScore, type TopicAnswer } from "../practice/grammarScore.js";
import { grammarSets, grammarTopicOrder, type StopTopic } from "./grammar.js";

const MIN = 60_000;
const DAY = 86_400_000;
// A Thursday noon; local time, with no DST change in the 61 days before it.
const NOW = new Date(2026, 5, 18, 12).getTime();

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

describe("grammarSets", () => {
  it.each([
    [{ share: 10, saved: 0 }, [8], 2],
    [{ share: 10, saved: 4 }, [8, 6], 0],
    [{ share: 1, saved: 3 }, [], 4],
    [{ share: 1, saved: 4 }, [5], 0],
    [{ share: 23, saved: 0 }, [8, 8, 7], 0],
  ])("sets of 5 to 8 %#", (o, sizes, saved) => {
    const r = grammarSets({ ...o, topics: ["a", "b", "c"].map((topic) => ({ topic, fresh: 90 })) });
    expect([r.sets.map((x) => x.size), r.saved]).toEqual([sizes, saved]);
  });
  it("each set has its own topic, in the order given", () => {
    const topics = ["b", "a", "c"].map((topic) => ({ topic, fresh: 90 }));
    expect(grammarSets({ share: 15, saved: 0, topics }).sets).toEqual([
      { topic: "b", size: 8 },
      { topic: "a", size: 7 },
    ]);
  });
  it("a topic with 4 fresh sentences is skipped, one with 6 gives 6", () => {
    const topics = [
      { topic: "a", fresh: 4 },
      { topic: "b", fresh: 6 },
    ];
    expect(grammarSets({ share: 10, saved: 0, topics })).toEqual({
      sets: [{ topic: "b", size: 6 }],
      saved: 4,
    });
  });
  it("5 or more left when the topics run out are not saved", () => {
    const topics = [{ topic: "a", fresh: 90 }];
    expect(grammarSets({ share: 23, saved: 0, topics })).toEqual({
      sets: [{ topic: "a", size: 8 }],
      saved: 0,
    });
  });
  it("with no topic to practice a small share is not saved either", () => {
    expect(grammarSets({ share: 3, saved: 1, topics: [] })).toEqual({ sets: [], saved: 0 });
    expect(grammarSets({ share: 1, saved: 0, topics: [{ topic: "a", fresh: 4 }] })).toEqual({
      sets: [],
      saved: 0,
    });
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
