import { describe, expect, it } from "vitest";
import {
  DEFAULT_FSRS_PARAMS,
  forgetting,
  gripOf,
  recallAt,
  replayElo,
  review,
  studyDayStart,
  type ItemState,
} from "@app/core";
import type { WordInfo } from "@app/db";
import { lessonCandidate, lessonSignals, toEloAnswers } from "./lessonSignals.js";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const info = (key: string, over: Partial<WordInfo> = {}): WordInfo =>
  ({
    key,
    state: "learning",
    pKnown: 0.5,
    source: "anki",
    decks: [],
    lookups: 0,
    noteIds: [],
    ...over,
  }) as WordInfo;

describe("lesson signals (algorithms.md 5.7.1)", () => {
  it("takes words you learn or know, and words you tapped", () => {
    expect(lessonCandidate(info("a"))).toBe(true);
    expect(lessonCandidate(info("b", { state: "seen" }))).toBe(false);
    expect(lessonCandidate(info("c", { state: "seen", lookups: 2 }))).toBe(true);
    expect(lessonCandidate(info("d", { state: "ignored", lookups: 2 }))).toBe(false);
    // Asked for by name: in, unless ignored.
    const named = lessonSignals(
      [info("b", { state: "seen" }), info("d", { state: "ignored" })],
      [],
      NOW,
      undefined,
      new Set(["b", "d"]),
    );
    expect(named.map((s) => s.key)).toEqual(["b"]);
    // Reviewed on its card today: left out, unless named.
    const [today, named2] = lessonSignals(
      [info("x"), info("y")],
      [],
      NOW,
      undefined,
      new Set(["y"]),
      new Set(["x", "y"]),
    );
    expect(today!.reviewedToday).toBe(true);
    expect(named2!.reviewedToday).toBe(false);
    // Anki: reviewed today as of the last sync.
    const [anki, yesterday] = lessonSignals(
      [info("a", { ankiLastReview: NOW - 1000 }), info("b", { ankiLastReview: NOW - 2 * DAY })],
      [],
      NOW,
    );
    expect(anki!.reviewedToday).toBe(true);
    expect(yesterday!.reviewedToday).toBe(false);
  });

  it("leaves topic answers out of a word's misses and streak", () => {
    const answers = toEloAnswers(
      [
        { key: "fiets", kind: "scramble", result: 1, at: NOW - 4 },
        { key: "fiets", kind: "scramble", result: 1, at: NOW - 3 },
        { key: "fiets", kind: "scramble", result: 1, at: NOW - 2 },
        {
          key: "fiets",
          kind: "scramble",
          result: 0,
          at: NOW - 1,
          fromTopic: true,
        },
      ],
      new Set(["scramble"]),
    );
    expect(answers[3]).toMatchObject({ fromTopic: true });
    const [fiets] = lessonSignals([info("fiets")], answers, NOW);
    expect(fiets!.lastWrongAt).toBeUndefined();
    expect(fiets!.practiceSafe).toBe(true);
  });

  it("reads taps, the last tap, misses and a safe streak", () => {
    const answers = toEloAnswers(
      [
        { key: "huis", kind: "gender", result: 0, at: NOW - 2 * DAY },
        { key: "fiets", kind: "scramble", result: 1, at: NOW - 3 },
        { key: "fiets", kind: "scramble", result: 1, at: NOW - 2 },
        { key: "fiets", kind: "cloze-typed", result: 1, at: NOW - 1 },
        { key: "x", kind: "no-such-kind", result: 1, at: NOW },
      ],
      new Set(["gender", "scramble", "cloze-typed"]),
    );
    expect(answers).toHaveLength(4);
    const [huis, fiets] = lessonSignals(
      [
        info("huis", { lookups: 4, lastLookupAt: NOW - DAY }),
        info("fiets", { evidence: { correct: 5, wrong: 0, lastAt: NOW } }),
      ],
      answers,
      NOW,
    );
    expect(huis).toMatchObject({
      taps: 4,
      recentTaps: 3,
      lastTapAt: NOW - DAY,
      lastWrongAt: NOW - 2 * DAY,
    });
    expect(fiets).toMatchObject({ practiceSafe: true, netClozes: 2, hasCard: true });
  });

  it("lowers a word's exercise level with the time since its last answer", () => {
    // Right in the morning, the lesson in the evening of the same study day.
    const answeredAt = studyDayStart(NOW) + 3_600_000;
    const evening = studyDayStart(NOW) + 18 * 3_600_000;
    const answers = toEloAnswers(
      [{ key: "huis", kind: "scramble", result: 1, at: answeredAt }],
      new Set(["scramble"]),
    );
    // The practice schedule saw the same answer (scramble trains forms).
    const items: ItemState[] = [review(undefined, "huis", "form", "good", answeredAt)];
    const at = (now: number) =>
      lessonSignals([info("huis")], answers, now, undefined, undefined, undefined, items)[0]!;
    const elo = replayElo(answers);
    // The signals carry what the Elo start needs (pKnown, taps, clozes, forgetting).
    const grip = (now: number) => gripOf(elo, "huis", at(now));
    const stored = gripOf(elo, "huis");
    // Answered today: the same grip, so the same exercise.
    expect(at(evening).forgetting ?? 0).toBe(0);
    expect(grip(evening)).toBe(stored);
    // Thirty days later recall has fallen, and so has the grip.
    const later = NOW + 30 * DAY;
    expect(at(later).forgetting).toBeLessThan(0);
    expect(grip(later)).toBeLessThan(stored);
    // Never below the range, even after years.
    expect(grip(NOW + 3000 * DAY)).toBeGreaterThanOrEqual(-4);
    // A miss in the morning fades by the evening, but the day of the answer still changes nothing.
    const missed = toEloAnswers(
      [{ key: "huis", kind: "scramble", result: 0, at: answeredAt }],
      new Set(["scramble"]),
    );
    const again = [review(undefined, "huis", "form", "again", answeredAt)];
    expect(recallAt(again[0]!, evening)).toBeLessThan(0.95);
    const [sameDay] = lessonSignals(
      [info("huis")],
      missed,
      evening,
      undefined,
      undefined,
      undefined,
      again,
    );
    expect(sameDay!.forgetting ?? 0).toBe(0);
    // A word with no schedule for that skill keeps its grip.
    const none = lessonSignals([info("huis")], answers, later)[0]!;
    expect(none.forgetting ?? 0).toBe(0);
  });

  it("reads forgetting with the skill's own parameters once it is tuned", () => {
    const answeredAt = studyDayStart(NOW) + 3_600_000;
    const answers = toEloAnswers(
      [{ key: "huis", kind: "scramble", result: 1, at: answeredAt }],
      new Set(["scramble"]),
    );
    const items: ItemState[] = [review(undefined, "huis", "form", "good", answeredAt)];
    const tuned = [...DEFAULT_FSRS_PARAMS];
    tuned[20] = 0.5;
    const later = NOW + 30 * DAY;
    const [s] = lessonSignals(
      [info("huis")],
      answers,
      later,
      undefined,
      undefined,
      undefined,
      items,
      (skill) => (skill === "form" ? tuned : undefined),
    );
    expect(s!.forgetting).toBeCloseTo(
      forgetting(recallAt(items[0]!, later, tuned), recallAt(items[0]!, answeredAt, tuned)),
      9,
    );
    expect(s!.forgetting).not.toBeCloseTo(
      forgetting(recallAt(items[0]!, later), recallAt(items[0]!, answeredAt)),
      3,
    );
  });
});
