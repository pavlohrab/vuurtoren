/** A word added twice, side by side or one after the other, is one card. */
import { defaultProfile, meaningKey } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveDictionary } from "./liveDictionary.js";
import type { LiveTexts } from "./liveTexts.js";
import { createLiveWords } from "./liveWords.js";
import { createLearnerCache } from "./liveLearner.js";
import type { InspectorEntry } from "./types.js";

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close();
});

async function setup() {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
  open.push(repo);
  const profile = defaultProfile("nl", [], "native");
  await repo.append({ type: "LanguageProfileSet", profile });
  const { services } = createLiveWords({
    repo,
    lang: async () => "nl",
    learner: createLearnerCache(repo, async () => "nl"),
    dictionary: { dictionaryFor: async () => ({}) } as unknown as LiveDictionary,
    texts: { view: async () => null } as unknown as LiveTexts,
    profile: async () => profile,
    todayWords: async () => [],
    anki: () => Promise.reject(new Error("no Anki")),
    ankiSnapshot: () => Promise.reject(new Error("no Anki")),
    nlp: () => Promise.reject(new Error("no server")),
    synced: () => undefined,
  });
  return { repo, services };
}

/** A word of a page read before it had a card. */
function entry(gloss: string, key = "bank", article = "de", pos = "NOUN"): InspectorEntry {
  return {
    textId: "",
    tokenIndex: -1,
    surface: "bank",
    lemma: "bank",
    key,
    label: "new",
    state: "unknown",
    pKnown: 0,
    pos,
    ...(article ? { article } : {}),
    glosses: [gloss],
    decks: [],
    inAnki: false,
    anki: { status: "absent", noteIds: [], cardIds: [], native: true },
    sentence: "De bank is dicht.",
    sentenceHighlight: [3, 7],
  } as unknown as InspectorEntry;
}

const notesOf = async (repo: VuurtorenRepository, key = "bank") =>
  (await repo.word("nl", key))?.noteIds ?? [];

it("a word from Talk's card keeps Talk's source and tag, also when it is marked known", async () => {
  const { repo, services } = await setup();
  const append = vi.spyOn(repo, "append");
  const { noteId } = await services.addToAnki(entry("bench"), { from: "converse" });
  await services.markKnown(entry("to bank", "bank", "", "VERB"), { from: "converse" });
  const text = await services.addToAnki(entry("shoal", meaningKey("bank", "shoal")));
  const notes = append.mock.calls
    .flatMap(([e]) => e)
    .flatMap((e) => (e.type === "NativeNotesAdded" ? e.notes : []));
  for (const n of notes.filter((x) => x.id !== text.noteId)) {
    expect(Object.values(n.fields)).toContain("Vuurtoren conversation");
    expect(n.tags).toContain("vuurtoren::from::converse");
  }
  expect(notes.some((n) => n.id === noteId)).toBe(true);
  const other = notes.find((n) => n.id === text.noteId)!;
  expect(other.tags).toContain("vuurtoren::from::reading");
});

describe("a word added twice", () => {
  it("is one card when the two calls run side by side", async () => {
    const { repo, services } = await setup();
    const [a, b] = await Promise.all([
      services.addToAnki(entry("bench")),
      services.addToAnki(entry("bench")),
    ]);
    expect(b).toEqual(a);
    expect(await notesOf(repo)).toEqual([a.noteId]);
  });

  it("is one card when the second call comes after the first", async () => {
    const { repo, services } = await setup();
    const a = await services.addToAnki(entry("bench"));
    const b = await services.addToAnki(entry("bench"));
    expect(b).toEqual(a);
    expect(await notesOf(repo)).toEqual([a.noteId]);
  });

  it("stays two cards for two meanings and for a noun and a verb", async () => {
    const { repo, services } = await setup();
    await services.addToAnki(entry("bench"));
    await services.addToAnki(entry("bank (money)"));
    await services.addToAnki(entry("to bank", "bank", "", "VERB"));
    const key = meaningKey("bank", "shoal");
    await services.addToAnki(entry("shoal", key));
    expect(await notesOf(repo)).toHaveLength(3);
    expect(await notesOf(repo, key)).toHaveLength(1);
  });

  it("is marked known on the card that is there, with no Undo that would remove it", async () => {
    const { repo, services } = await setup();
    const a = await services.addToAnki(entry("bench"));
    expect(await services.markKnown(entry("bench"))).toEqual({});
    expect(await notesOf(repo)).toEqual([a.noteId]);
    expect((await repo.word("nl", "bank"))?.state).toBe("known");
  });
});
