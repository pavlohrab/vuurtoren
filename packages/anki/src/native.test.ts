import { defaultProfile } from "@app/core";
import { describe, expect, it } from "vitest";
import { knownSchedule } from "@app/core";
import { addWord, firstCardAt, firstCardOf, markNativeKnown, studyNativeFirst } from "./native.js";

describe("native word commands", () => {
  it("Add to my words records a Vuurtoren note and card in the profile's deck", async () => {
    const events: unknown[] = [];
    const anki = () => Promise.reject(new Error("Anki must not be asked"));
    const res = await addWord(anki, async (e) => events.push(e), {
      profile: defaultProfile("nl"),
      context: { source: "reading" },
      word: "de fiets",
      gloss: "bicycle",
      sentence: "Ik pak de <b>fiets</b>.",
    });
    expect(res).toMatchObject({
      deck: "Vuurtoren::Nederlands::Reading",
      key: "fiets",
      cardIds: [],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "NativeNotesAdded",
      origin: "vuurtoren",
      notes: [{ key: "fiets", gloss: "bicycle", sentence: "Ik pak de fiets." }],
      cards: [{ deck: "Vuurtoren::Nederlands::Reading", ord: 0 }],
    });
  });

  it("Add to Anki is used in connected mode", async () => {
    const anki = () => Promise.reject(new Error("asked Anki"));
    await expect(
      addWord(anki, async () => undefined, {
        profile: defaultProfile("nl", [], "connected"),
        context: { source: "reading" },
        word: "huis",
      }),
    ).rejects.toThrow("asked Anki");
  });

  it("Mark known gives cards a mature interval; Learn next moves them to the front", async () => {
    const events: { changes: { schedule?: { scheduledDays: number }; position?: number }[] }[] = [];
    const record = async (e: unknown) => events.push(e as (typeof events)[number]);
    await markNativeKnown(record, { lang: "nl", key: "huis", cardIds: [7] }, 1000);
    expect(events[0]?.changes[0]?.schedule?.scheduledDays).toBeGreaterThanOrEqual(21);
    await studyNativeFirst(record, { lang: "nl", cardIds: [7] }, 5000);
    expect(events[1]?.changes[0]?.position).toBe(-5000);
  });

  it("Mark known keeps a later date, and says so for the replay", async () => {
    const events: unknown[] = [];
    const record = async (e: unknown) => events.push(e);
    const day = 86_400_000;
    const later = { ...knownSchedule(undefined, 1000), due: 1000 + 365 * day, stability: 400 };
    await markNativeKnown(
      record,
      { lang: "nl", key: "huis", cardIds: [7], schedules: new Map([[7, later]]) },
      1000,
    );
    expect(events[0]).toMatchObject({
      notSooner: true,
      changes: [{ cardId: 7, schedule: { due: later.due, stability: 400, scheduledDays: 365 } }],
    });
  });
});

describe("the id of a word's first flashcard", () => {
  const first = (lang: string, key: string) =>
    firstCardOf(
      { profile: defaultProfile(lang), context: { source: "reading" }, word: key, key, gloss: "x" },
      0,
    );
  const idOf = (e: ReturnType<typeof first>) => e.cards[0]!.id;

  it("comes from the language and the word", () => {
    expect(idOf(first("nl", "bank"))).toBe(idOf(first("nl", "bank")));
    expect(idOf(first("nl", "bank"))).not.toBe(idOf(first("nl", "bank~bench")));
    expect(idOf(first("nl", "bank"))).not.toBe(idOf(first("de", "bank")));
  });

  it("stays what it is from 0.5.3 on, and so does the next one", () => {
    const e = first("nl", "gracht");
    expect([idOf(e), idOf(firstCardAt(e, 0)), idOf(firstCardAt(e, 1))]).toEqual([
      400_437_647_441, 400_437_647_441, 165_122_635_031,
    ]);
    const next = firstCardAt(e, 1);
    expect(next.cards[0]!.noteId).toBe(next.notes[0]!.id);
    expect(next.notes[0]).toEqual({ ...e.notes[0], id: next.notes[0]!.id });
  });
});
