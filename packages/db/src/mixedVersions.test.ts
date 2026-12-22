/**
 * A device with 0.4.9 reads what this version writes, when both sync. The old code is in
 * test/v0.4.9 (scripts/vendor-db-0.4.9.sh).
 */
import {
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  type ItemState,
  answerCard,
  cardNotBefore,
  nextStudyDayStart,
  ref,
} from "@app/core";
import { describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { type VuurtorenRepository, createRepository } from "./repository.js";
import { ensureStartDay } from "./today.js";
import type { AppEvent, SyncEvent, canApply } from "./types.js";

const DAY = Date.UTC(2026, 11, 14, 3);
const AT = DAY + 6 * 3_600_000;
const OLD_NOW = DAY + 86_400_000;

// A path in a variable, so that typecheck does not follow it into the old code.
const OLD: string = "../test/v0.4.9";

/** The calls of 0.4.9 this test makes. */
type OldRepository = Pick<
  VuurtorenRepository,
  | "importEvents"
  | "rebuild"
  | "hasNewerEvents"
  | "practiceAnswers"
  | "practiceItems"
  | "setting"
  | "nativeCard"
  | "nativeReviews"
>;

async function openRepository049() {
  const repository = (await import(`${OLD}/repository.js`)) as {
    createRepository: (...args: Parameters<typeof createRepository>) => Promise<OldRepository>;
  };
  const node = (await import(`${OLD}/node.js`)) as { createNodeDriver: typeof createNodeDriver };
  const types = (await import(`${OLD}/types.js`)) as { canApply: typeof canApply };
  const repo = await repository.createRepository(await node.createNodeDriver(":memory:"), {
    deviceId: "old",
    now: () => OLD_NOW,
  });
  return { repo, canApply: types.canApply };
}

const ctx = { options: DEFAULT_DECK_OPTIONS, params: DEFAULT_FSRS_PARAMS, fuzz: false };
const held = answerCard(undefined, 4, DAY - 40 * 86_400_000, ctx);
/** The card after its review in a lesson, as this version writes it. */
const reviewed = cardNotBefore(answerCard(held, 3, AT, ctx), nextStudyDayStart(AT));

const state: ItemState = {
  key: "kat",
  skill: "recognition",
  due: AT + 86_400_000,
  stability: 1,
  difficulty: 5,
  elapsedDays: 0,
  scheduledDays: 1,
  reps: 1,
  lapses: 0,
  state: 2,
  lastReview: AT,
};

const answer = {
  type: "ExerciseAnswered",
  lang: "nl",
  correct: true,
  grade: "good",
  ms: 900,
} as const;

const settings = { newWordsPerDay: 10, lessonSize: 15, minutesPerDay: 20 };

/** What a device with this version wrote, as sync carries it. */
async function logFromThisVersion(): Promise<SyncEvent[]> {
  let t = AT;
  const repo = await createRepository(await createNodeDriver(), {
    deviceId: "new",
    now: () => t++,
  });
  const events: AppEvent[] = [
    {
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "apkg",
      notetypes: [
        {
          id: "vuurtoren-word",
          name: "Vuurtoren Word",
          kind: "standard",
          fields: ["Word"],
          templates: [{ name: "Recognition", front: "{{Word}}", back: "{{Word}}" }],
          css: "",
        },
      ],
      decks: [{ name: "Dutch", options: DEFAULT_DECK_OPTIONS }],
      notes: [{ id: 1, notetypeId: "vuurtoren-word", fields: ["kat"], tags: [], key: "kat" }],
      cards: [{ id: 101, noteId: 1, ord: 0, deck: "Dutch", position: 0, schedule: held }],
    },
    {
      type: "TodayPlanned",
      lang: "nl",
      day: DAY,
      dayEnd: nextStudyDayStart(AT),
      plan: {
        day: DAY,
        dayEnd: nextStudyDayStart(AT),
        stop: "A2",
        minutes: 20,
        pace: 30,
        steps: [{ kind: "words", items: [ref.item("kat", "recognition")] }],
        spread: 0,
        grammarSaved: 0,
      },
    },
    {
      ...answer,
      key: "kat",
      skill: "recognition",
      kind: "meaning-choice",
      at: AT,
      state,
      planRefs: [ref.item("kat", "recognition")],
    },
    {
      ...answer,
      key: "in",
      skill: "recall",
      kind: "topic-cloze",
      at: AT + 1,
      topic: "prepositions",
      fromTopic: true,
      planRefs: [ref.grammar("prepositions", 0)],
    },
    // The second go of a missed topic exercise names no topic.
    { ...answer, key: "in", skill: "recall", kind: "topic-cloze", at: AT + 2, fromTopic: true },
    {
      type: "CardReviewed",
      lang: "nl",
      cardId: 101,
      rating: 3,
      at: AT + 3,
      durationMs: 1000,
      previous: held,
      schedule: reviewed,
      notBefore: nextStudyDayStart(AT),
      via: "practice",
    },
    { type: "SettingChanged", key: "settings", value: settings },
  ];
  for (const e of events) await repo.append(e);
  await ensureStartDay(repo, "nl", AT);
  return repo.exportEvents();
}

describe("this version's log on a 0.4.9 device", () => {
  it("a 0.5.0 log replays on the 0.4.9 projections without a failure", async () => {
    const log = await logFromThisVersion();
    const old = await openRepository049();
    // Only the plan is new to 0.4.9; it keeps it for later and applies the rest.
    expect(log.filter((e) => !old.canApply(e.event.type, e.v)).map((e) => e.event.type)).toEqual([
      "TodayPlanned",
    ]);

    await expect(old.repo.importEvents(log)).resolves.toEqual({
      added: log.length,
      invalid: 0,
      rebuilt: false,
      failed: [],
    });
    // As imported, and again after a replay of the whole log.
    for (const replay of [false, true]) {
      if (replay) await old.repo.rebuild();
      expect(await old.repo.hasNewerEvents()).toBe(true);
      expect((await old.repo.practiceAnswers("nl")).map((a) => a.key)).toEqual(["kat", "in", "in"]);
      expect(await old.repo.practiceItems("nl")).toEqual([state]);
      expect(await old.repo.setting("settings")).toEqual(settings);
      expect((await old.repo.nativeCard("nl", 101))?.card.schedule).toEqual(reviewed);
      expect(await old.repo.nativeReviews("nl")).toEqual([
        { cardId: 101, at: AT + 3, rating: 3, kind: "review", durationMs: 1000 },
      ]);
    }
  });
});
