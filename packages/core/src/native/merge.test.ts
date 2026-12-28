import { describe, expect, it } from "vitest";
import { joinReviews, joinedSchedule, takeIn } from "./merge.js";
import { DEFAULT_FSRS_PARAMS, knownSchedule, replayReviews } from "./schedule.js";
import { type CardReview, DEFAULT_DECK_OPTIONS, type NativeNote } from "./types.js";

const DAY = 86_400_000;
const T = Date.UTC(2026, 11, 20, 12);
const CTX = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS };

/** Good on each of `days` before today (`again`: Again instead). */
const answers = (days: number[], again = false): CardReview[] =>
  days.map((d, i) => ({
    cardId: 1,
    at: T - d * DAY,
    rating: again ? 1 : 3,
    kind: i ? "review" : "learn",
    durationMs: 0,
  }));

describe("the schedule of cards that become one", () => {
  it("a word forgotten since its Anki answers, then marked known, is not due a year away", () => {
    const anki = answers([700, 698, 690, 660, 540, 300]);
    const known = knownSchedule(undefined, T - DAY, () => 0.5);
    const got = joinedSchedule(
      [
        { schedule: replayReviews(anki, CTX)!, answers: anki },
        { schedule: known, answers: answers([5], true) },
      ],
      CTX,
    )!;
    expect(replayReviews(anki, CTX)!.stability).toBeGreaterThan(300);
    expect([got.due, got.stability]).toEqual([known.due, known.stability]);
  });

  it("an answer that came in twice keeps the day it was given in", () => {
    const [copy] = answers([3]);
    const own = { ...copy!, cardId: 2, notBefore: T - 2 * DAY };
    for (const lists of [
      [[copy!], [own]],
      [[own], [copy!]],
    ])
      expect(joinReviews(lists)).toEqual([{ ...copy, notBefore: own.notBefore }]);
  });

  it("nothing is scheduled when no card is", () => {
    expect(joinedSchedule([], CTX)).toBeNull();
  });
});

describe("a note takes in what another had", () => {
  const note: NativeNote = {
    id: 5,
    notetypeId: "vuurtoren-word",
    fields: ["fiets"],
    tags: ["a"],
    key: "fiets",
    gloss: "bike",
    sentence: "Mijn fiets.",
  };

  it("fills what is missing and keeps what differs, once", () => {
    const got = {
      article: "de",
      gloss: "bicycle",
      sentence: "Een fiets.",
      sentenceTranslation: "A bike.",
      sentenceAudio: "sentence-2",
      audio: "word-1",
      aliases: ["fiets", "rijwiel"],
      tags: ["b", "vuurtoren::starter"],
      more: { fields: ["van oma"] },
    };
    const once = takeIn(note, got);
    expect(once).toEqual({
      ...note,
      article: "de",
      audio: "word-1",
      aliases: ["rijwiel"],
      tags: ["a", "b"],
      more: {
        glosses: ["bicycle"],
        sentences: [{ text: "Een fiets.", translation: "A bike." }],
        audio: ["sentence-2"],
        fields: ["van oma"],
      },
    });
    expect(takeIn(once, got)).toEqual(once);
  });

  it("a translation without its sentence goes only to the note it was made for", () => {
    const got = { sentenceTranslation: "My bike." };
    expect(takeIn(note, got)).toEqual(note);
    expect(takeIn(note, got, true).sentenceTranslation).toBe("My bike.");
  });
});
