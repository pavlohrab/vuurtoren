import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type NativeCard, defaultProfile, meaningKey } from "@app/core";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { type NativeWordAddedEvent, addWordToMyWords, firstCardOf } from "./native.js";
import {
  type StarterWord,
  addStarterMeanings,
  addStarterWords,
  starterDeck,
  starterLevelOf,
  starterLevelsHeld,
  starterBand,
  starterLevelName,
  type StarterRevision,
  starterNote,
  starterRevisions,
  starterSecond,
  starterSecondNote,
  starterTags,
} from "./starter.js";

const WORDS: StarterWord[] = Array.from({ length: 1500 }, (_, i) => ({
  rank: i + 1,
  word: i === 4 ? "huis" : `woord${i + 1}`,
  pos: "noun",
  ...(i === 4 ? { article: "het" } : {}),
  gloss: i === 4 ? "house" : `word ${i + 1}`,
  ...(i === 4
    ? { sentence: "Het huis is groot.", translation: "The house is big.", mark: [4, 8] }
    : {}),
}));

type Ev = NativeWordAddedEvent;
function recorder() {
  const events: Ev[] = [];
  return { events, record: async (e: Ev) => void events.push(e) };
}
const notesOf = (events: Ev[]) => events.flatMap((e) => e.notes);
const cardsOf = (events: Ev[]) => events.flatMap((e) => e.cards);

describe("starter words", () => {
  it("names the levels' decks and reads them back", () => {
    expect(starterDeck(1)).toBe("Vuurtoren · Woorden 1–500");
    expect(starterDeck(6)).toBe("Vuurtoren · Woorden 2501–3000");
    expect(starterLevelOf("Vuurtoren · Woorden 4501–5000")).toBe(10);
    expect(starterLevelOf("Vuurtoren::Nederlands")).toBeNull();
    expect(
      starterLevelsHeld([{ name: starterDeck(3) }, { name: "x" }, { name: starterDeck(1) }]),
    ).toEqual([1, 3]);
  });

  it("adds a level as new cards of Vuurtoren's word type, in order of rank, decks closed", async () => {
    const { events, record } = recorder();
    const r = await addStarterWords(record, {
      lang: "nl",
      words: WORDS,
      levels: [1],
      held: new Map(),
    });
    expect(r).toEqual({ added: 500, skipped: 0, decks: [starterDeck(1)] });
    expect(events).toHaveLength(2); // 300 notes per event
    const notes = notesOf(events);
    const cards = cardsOf(events);
    expect(cards.map((c) => c.position)).toEqual(WORDS.slice(0, 500).map((w) => w.rank));
    expect(cards.every((c) => !c.schedule && c.deck === starterDeck(1))).toBe(true);
    const huis = notes.find((n) => n.key === "huis")!;
    expect(huis.notetypeId).toBe("vuurtoren-word");
    expect(huis.fields.slice(0, 4)).toEqual([
      "het huis",
      "house",
      "Het <b>huis</b> is groot.",
      "The house is big.",
    ]);
    expect(huis.article).toBe("het");
    // The audio pack's clip ids, kept on the note (sha1 of "het huis" and of the sentence).
    expect(huis.audio).toBe("word-7f3acd97cd7cde99");
    expect(huis.sentenceAudio).toMatch(/^sentence-[0-9a-f]{16}$/);
    const first = events[0] as NativeWordAddedEvent;
    expect(first.decks[0]!.options.newPerDay).toBe(0);
  });

  it("is idempotent: words already held are skipped, and ids are fixed", async () => {
    const a = recorder();
    await addStarterWords(a.record, { lang: "nl", words: WORDS, levels: [1], held: new Map() });
    const held = new Map<string, NativeCard[]>(
      cardsOf(a.events).map((c) => [notesOf(a.events).find((n) => n.id === c.noteId)!.key!, [c]]),
    );
    const b = recorder();
    const r = await addStarterWords(b.record, { lang: "nl", words: WORDS, levels: [1], held });
    expect(r).toMatchObject({ added: 0, skipped: 500 });
    expect(b.events).toEqual([]);
    const c = recorder();
    await addStarterWords(c.record, { lang: "nl", words: WORDS, levels: [1], held: new Map() });
    expect(notesOf(c.events).map((n) => n.id)).toEqual(notesOf(a.events).map((n) => n.id));
  });
});

describe("ids of the cards that people have", () => {
  /** `word note card` of all 5270 cards of the list, made with the code and the list of v0.5.2. */
  const OF_V052 = "345ca969b40cebb377c9d6ee8573bf3d84a49e385e4955636bc9c1a2fa8b071c";
  const list = new URL("../../../content/starter/nl-5000.json", import.meta.url);
  const { words } = JSON.parse(readFileSync(list, "utf8")) as { words: StarterWord[] };
  const hashOf = (events: Ev[]) => {
    const keyOf = new Map(notesOf(events).map((n) => [n.id, n.key]));
    const lines = cardsOf(events).map((c) => `${keyOf.get(c.noteId)} ${c.noteId} ${c.id}`);
    return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
  };

  it("the levels and the first flashcards of their words have the ids of 0.5.2", async () => {
    // The same SHA-1 for the 10,540 clip names of the notes, without a wait for another thread at
    // each one.
    const digest = async (_: string, text: Uint8Array) =>
      new Uint8Array(createHash("sha1").update(text).digest()).buffer;
    vi.stubGlobal("crypto", { subtle: { digest } });
    onTestFinished(() => void vi.unstubAllGlobals());
    const { events, record } = recorder();
    const levels = Array.from({ length: 10 }, (_, i) => i + 1);
    await addStarterWords(record, { lang: "nl", words, levels, held: new Map() });
    expect(hashOf(events)).toBe(OF_V052);
    // Review makes the card of such a word from the starter's note.
    const profile = defaultProfile("nl");
    const first = notesOf(events).map((note) =>
      firstCardOf(
        { profile, context: { source: "reading" }, word: note.key!, key: note.key!, note },
        0,
      ),
    );
    expect(hashOf(first)).toBe(OF_V052);
  });
});

describe("starter bands", () => {
  it("names levels by the stories' CEFR bands, at the edges", () => {
    const bandOfRank = (rank: number) => starterBand(Math.ceil(rank / 500));
    expect([500, 501, 1000, 1001, 2000, 2001, 3500, 3501, 4930].map(bandOfRank)).toEqual([
      "A1",
      "A1",
      "A1",
      "A2",
      "A2",
      "B1",
      "B1",
      "B2",
      "B2",
    ]);
    expect(starterLevelName(1)).toBe("A1 · 1–500");
    expect(starterLevelName(10, 4930)).toBe("B2 · 4501–4930");
  });
});

describe("a word's second meaning", () => {
  const BANK: StarterWord = {
    rank: 3,
    word: "bank",
    pos: "noun",
    article: "de",
    gloss: "couch, sofa",
    sentence: "We zitten op de bank.",
    translation: "We are sitting on the sofa.",
    mark: [16, 20],
    second: {
      article: "de",
      gloss: "bank",
      sense: "a bank (financial institution)",
      sentence: "Ik haal geld bij de bank.",
      translation: "I get money from the bank.",
      mark: [20, 24],
    },
  };
  const words = [BANK, ...WORDS.slice(3, 1000)];
  // The key the reader gives this meaning, from the same English.
  const BANK_KEY = meaningKey("bank", "a bank (financial institution)");

  it("gets its own card, keyed by the reader's sense, one level later", async () => {
    const { events, record } = recorder();
    const r = await addStarterWords(record, { lang: "nl", words, levels: [1, 2], held: new Map() });
    const notes = notesOf(events);
    const second = notes.find((n) => n.key === BANK_KEY)!;
    expect(second.gloss).toBe("bank");
    expect(second.fields.slice(0, 4)).toEqual([
      "de bank",
      "bank",
      "Ik haal geld bij de <b>bank</b>.",
      "I get money from the bank.",
    ]);
    expect(notes.find((n) => n.key === "bank")!.gloss).toBe("couch, sofa");
    const card = cardsOf(events).find((c) => c.noteId === second.id)!;
    expect(card).toMatchObject({ deck: starterDeck(2), position: 503 });
    expect(r.added).toBe(notes.length);
  });

  it("comes to a learner who has the levels already, only for words they still hold", async () => {
    const a = recorder();
    const shipped: StarterWord = { ...BANK };
    delete shipped.second;
    await addStarterWords(a.record, {
      lang: "nl",
      words: [shipped, ...WORDS.slice(3, 1000)],
      levels: [1, 2],
      held: new Map(),
    });
    const held = new Map<string, NativeCard[]>(
      cardsOf(a.events).map((c) => [notesOf(a.events).find((n) => n.id === c.noteId)!.key!, [c]]),
    );
    const b = recorder();
    const r = await addStarterMeanings(b.record, { lang: "nl", words, levels: [1, 2], held });
    expect(notesOf(b.events).map((n) => n.key)).toEqual([BANK_KEY]);
    expect(r.added).toBe(1);
    held.delete("bank");
    const c = recorder();
    await addStarterMeanings(c.record, { lang: "nl", words, levels: [1, 2], held });
    expect(c.events).toEqual([]);
  });

  it("waits for the level it belongs to", async () => {
    const { events, record } = recorder();
    await addStarterWords(record, { lang: "nl", words, levels: [1], held: new Map() });
    expect(notesOf(events).some((n) => n.key === BANK_KEY)).toBe(false);
  });

  it("is not added twice: fixed ids, and a meaning already held is skipped", async () => {
    const a = recorder();
    await addStarterWords(a.record, { lang: "nl", words, levels: [2], held: new Map() });
    const id = notesOf(a.events).find((n) => n.key === BANK_KEY)!.id;
    const b = recorder();
    await addStarterWords(b.record, { lang: "nl", words, levels: [2], held: new Map() });
    expect(notesOf(b.events).find((n) => n.key === BANK_KEY)!.id).toBe(id);
    const c = recorder();
    const held = new Map<string, NativeCard[]>([[BANK_KEY, [cardsOf(a.events)[0]!]]]);
    await addStarterWords(c.record, { lang: "nl", words, levels: [2], held });
    expect(notesOf(c.events).some((n) => n.key === BANK_KEY)).toBe(false);
  });

  it("is found by the sense the reader picks, not by another sense of the word", () => {
    expect(starterSecond(words, "bank", "a bank (financial institution)")).toBe(BANK);
    expect(starterSecond(words, "bank", "bench")).toBeUndefined();
    expect(starterSecond(words, "huis", "a bank (financial institution)")).toBeUndefined();
  });

  it("studied before its level, is the starter's own note, and the level then skips it", async () => {
    const profile = { ...defaultProfile("nl"), mode: "native" as const };
    const a = recorder();
    const note = await starterSecondNote(BANK, starterTags(profile.tags));
    const added = await addWordToMyWords(a.record, {
      profile,
      context: { source: "reading" },
      word: "de bank",
      key: BANK_KEY,
      note,
    });
    expect(added).toMatchObject({ noteId: note.id, key: BANK_KEY });
    expect(notesOf(a.events)).toEqual([note]);
    expect(cardsOf(a.events).map((c) => [c.id, c.noteId])).toEqual([[note.id + 1, note.id]]);
    const held = new Map<string, NativeCard[]>([[BANK_KEY, cardsOf(a.events)]]);
    const b = recorder();
    await addStarterWords(b.record, { lang: "nl", words, levels: [2], held });
    expect(notesOf(b.events).some((n) => n.key === BANK_KEY || n.id === note.id)).toBe(false);
  });
});

describe("starter revisions", () => {
  const OLD: StarterWord = {
    rank: 178,
    word: "zeker",
    pos: "adverb",
    gloss: "probably",
    sentence: "Ze is zeker al thuis.",
    translation: "She's probably home already.",
    mark: [6, 11],
  };
  const NEW: StarterWord = { ...OLD, gloss: "certainly, sure; probably" };
  const REVISION: StarterRevision = {
    rank: 178,
    word: "zeker",
    from: [{ gloss: "probably", sentence: "Ze is zeker al thuis." }],
  };

  it("brings a note that still has the old text up to date, keeping its id", async () => {
    const note = await starterNote(OLD, ["vuurtoren", "vuurtoren::starter"]);
    const [r, ...rest] = await starterRevisions([NEW], [REVISION], [note]);
    expect(rest).toEqual([]);
    expect(r!.id).toBe(note.id);
    expect(r!.expect).toEqual({ gloss: "probably", sentence: "Ze is zeker al thuis." });
    expect(r!.set.gloss).toBe("certainly, sure; probably");
    expect(r!.set.fields[1]).toBe("certainly, sure; probably");
    expect(r!.reset).toBeUndefined();
  });

  it("leaves a note alone when its English is no longer the old one", async () => {
    const note = { ...(await starterNote(OLD, [])), gloss: "for sure" };
    expect(await starterRevisions([NEW], [REVISION], [note])).toEqual([]);
  });

  it("finds a converted Anki note by its key, not its id", async () => {
    const note = { ...(await starterNote(OLD, [])), id: 1_600_000_000_000 };
    const [r] = await starterRevisions([NEW], [REVISION], [note]);
    expect(r!.id).toBe(1_600_000_000_000);
  });

  it("carries reset, and a new sentence with its English and clip", async () => {
    const note = await starterNote(OLD, []);
    const moved: StarterWord = {
      ...NEW,
      sentence: "Weet je het zeker?",
      translation: "Are you sure?",
      mark: [12, 17],
    };
    const [r] = await starterRevisions([moved], [{ ...REVISION, reset: true }], [note]);
    expect(r!.reset).toBe(true);
    expect(r!.set.sentence).toBe("Weet je het zeker?");
    expect(r!.set.sentenceTranslation).toBe("Are you sure?");
    expect(r!.set.fields[2]).toBe("Weet je het <b>zeker</b>?");
    expect(r!.set.sentenceAudio).not.toBe(note.sentenceAudio);
  });

  it("writes nothing once the note has the new text, even when from equals the current text", async () => {
    // The 130-note shape: only the fields changed, so `from` is the current gloss and sentence.
    const old = await starterNote(OLD, []);
    const changed: StarterWord = { ...OLD, translation: "She is probably home already." };
    const rev: StarterRevision = {
      ...REVISION,
      from: [{ gloss: "probably", sentence: "Ze is zeker al thuis." }],
    };
    const first = await starterRevisions([changed], [rev], [old]);
    expect(first).toHaveLength(1);
    const now: typeof old = {
      ...old,
      fields: first[0]!.set.fields,
      gloss: first[0]!.set.gloss!,
      ...(first[0]!.set.sentenceTranslation !== undefined
        ? { sentenceTranslation: first[0]!.set.sentenceTranslation }
        : {}),
    };
    expect(await starterRevisions([changed], [rev], [now])).toEqual([]);
  });
});
