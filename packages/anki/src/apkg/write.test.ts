/**
 * Writing a package and reading it back: what Vuurtoren writes, Vuurtoren (and Anki) reads.
 */
import { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  type CardReview,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  type NativeCard,
  type NativeNote,
  answerCard,
} from "@app/core";
import { convertWordNote } from "../convert.js";
import { VUURTOREN_NOTETYPE, VUURTOREN_NOTETYPE_ANKI_ID } from "../native.js";
import { buildNativeImport } from "./convert.js";
import { type OpenSqlite, readAnkiPackage } from "./read.js";
import { type CreateSqlite, revlogRows, writeAnkiPackage } from "./write.js";

const create: CreateSqlite = async () => {
  const db = new DatabaseSync(":memory:");
  return {
    exec: async (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    bytes: async () => new Uint8Array(db.serialize()),
    close: async () => db.close(),
  };
};
const open: OpenSqlite = async (bytes) => {
  const db = new DatabaseSync(":memory:");
  db.deserialize(bytes);
  return {
    all: async (sql) => db.prepare(sql).all() as Record<string, unknown>[],
    close: async () => db.close(),
  };
};

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 19, 12);
const ctx = { options: DEFAULT_DECK_OPTIONS, params: [] as number[], fuzz: false };

function input() {
  const note = (id: number, word: string, gloss: string, extra = ""): NativeNote => ({
    id,
    notetypeId: VUURTOREN_NOTETYPE.id,
    fields: [word, gloss, `Ik zie ${word}.${extra}`, "", ""],
    tags: ["vuurtoren"],
    key: word,
  });
  // A card learned 10 days ago and reviewed since; a new card; a suspended new card.
  const t0 = NOW - 10 * DAY;
  const reviews: CardReview[] = [
    { cardId: 201, at: t0, rating: 3, kind: "learn", durationMs: 4000 },
    { cardId: 201, at: t0 + 10 * 60_000, rating: 3, kind: "learn", durationMs: 3000 },
    { cardId: 201, at: t0 + 3 * DAY, rating: 3, kind: "review", durationMs: 2000 },
  ];
  let s = answerCard(undefined, 3, reviews[0]!.at, ctx);
  s = answerCard(s, 3, reviews[1]!.at, ctx);
  s = answerCard(s, 3, reviews[2]!.at, ctx);
  const cards: NativeCard[] = [
    { id: 201, noteId: 101, ord: 0, deck: "Vuurtoren::Nederlands", position: 0, schedule: s },
    { id: 202, noteId: 102, ord: 0, deck: "Vuurtoren::Nederlands", position: 5 },
    {
      id: 203,
      noteId: 103,
      ord: 0,
      deck: "Vuurtoren::Nederlands::Talk",
      position: 1,
      suspended: true,
    },
  ];
  return {
    notetypes: [VUURTOREN_NOTETYPE],
    decks: [
      {
        name: "Vuurtoren::Nederlands",
        options: { ...DEFAULT_DECK_OPTIONS, desiredRetention: 0.85, newPerDay: 12 },
      },
      { name: "Vuurtoren::Nederlands::Talk", options: DEFAULT_DECK_OPTIONS },
    ],
    notes: [
      note(101, "fiets", "bicycle", '<img src="fiets.png">'),
      note(102, "huis", "house"),
      note(103, "gezellig", "cosy"),
    ],
    cards,
    reviews,
    media: [
      { name: "fiets.png", bytes: async () => new Uint8Array([1, 2, 3]) },
      { name: "unused.png", bytes: async () => new Uint8Array([9]) },
    ],
    now: NOW,
    schedule: s,
  };
}

describe("writeAnkiPackage", () => {
  it("writes notes, cards, decks with options, history and used media that read back", async () => {
    const inp = input();
    const { bytes, summary } = await writeAnkiPackage(inp, create);
    expect(summary).toEqual({ notes: 3, cards: 3, reviews: 3, media: 1 });
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(["0", "collection.anki21", "media"]);
    expect(JSON.parse(new TextDecoder().decode(files["media"]))).toEqual({ "0": "fiets.png" });

    const col = await readAnkiPackage(bytes, open);
    expect(col.notetypes.map((t) => [t.id, t.name, t.fields])).toEqual([
      [VUURTOREN_NOTETYPE_ANKI_ID, VUURTOREN_NOTETYPE.name, VUURTOREN_NOTETYPE.fields],
    ]);
    // Parent decks come along; options per deck.
    expect(col.decks.map((d) => d.name).sort()).toEqual([
      "Default",
      "Vuurtoren",
      "Vuurtoren::Nederlands",
      "Vuurtoren::Nederlands::Talk",
    ]);
    const nl = col.decks.find((d) => d.name === "Vuurtoren::Nederlands")!;
    expect(nl.options.desiredRetention).toBe(0.85);
    expect(nl.options.newPerDay).toBe(12);
    expect(col.notes.map((n) => n.fields[0])).toEqual(["fiets", "huis", "gezellig"]);

    const byId = new Map(col.cards.map((c) => [c.id, c]));
    const review = byId.get(201)!;
    expect(review.type).toBe(2);
    expect(review.intervalDays).toBe(Math.round(inp.schedule.scheduledDays));
    // The due day survives the round trip (to the study day).
    expect(Math.abs(review.dueMs! - inp.schedule.due)).toBeLessThan(DAY);
    expect(byId.get(202)).toMatchObject({ type: 0, queue: 0, newPosition: 2 });
    expect(byId.get(203)).toMatchObject({ type: 0, queue: -1 });

    expect(col.reviews.map((r) => [r.cardId, r.ease, r.type, r.timeMs])).toEqual([
      [201, 3, 0, 4000],
      [201, 3, 0, 3000],
      [201, 3, 1, 2000],
    ]);
    expect(await col.media[0]!.bytes()).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("writes a card in its ten-minute step as one, and reads it back in that step", async () => {
    const inp = input();
    const options = inp.decks[0]!.options;
    const at = NOW - 60_000;
    const first = answerCard(undefined, 1, at - 60_000, ctx);
    const schedule = answerCard(first, 3, at, ctx);
    inp.cards[1] = { ...inp.cards[1]!, schedule };
    inp.reviews.push(
      { cardId: 202, at: at - 60_000, rating: 1, kind: "learn", durationMs: 1000 },
      { cardId: 202, at, rating: 3, kind: "learn", durationMs: 1000 },
    );
    expect(options.learningSteps).toEqual([1, 10]);
    const { bytes } = await writeAnkiPackage(inp, create);
    const db = new DatabaseSync(":memory:");
    db.deserialize(unzipSync(bytes)["collection.anki21"]!);
    const row = db.prepare("SELECT type, queue, left, due FROM cards WHERE id = 202").get();
    expect({ ...row }).toEqual({ type: 1, queue: 1, left: 1, due: (at + 600_000) / 1000 });

    const col = await readAnkiPackage(bytes, open);
    const { events } = await buildNativeImport(
      col,
      col.decks.map((d) => d.name),
      { lang: "nl", origin: "apkg" },
    );
    const back = events.flatMap((e) => e.cards).find((c) => c.id === 202)!;
    expect(back.schedule).toMatchObject({ state: 1, learningSteps: 1, due: at + 600_000 });
  });

  it("takes along the pictures and sounds a note keeps from merged words", async () => {
    const inp = input();
    inp.notes[1]!.more = {
      pictures: ['<img src="unused.png">'],
      audio: ["[sound:huis.mp3]", "word-huis"],
    };
    inp.media.push({ name: "huis.mp3", bytes: async () => new Uint8Array([7]) });
    const { bytes } = await writeAnkiPackage(inp, create);
    const media = JSON.parse(new TextDecoder().decode(unzipSync(bytes)["media"]));
    expect(Object.values(media).sort()).toEqual(["fiets.png", "huis.mp3", "unused.png"]);
  });

  it("gives back the sentences, meanings, notes, pictures and sounds a note keeps beside ours", async () => {
    const inp = input();
    Object.assign(inp.notes[1]!, {
      fields: ["het huis", "house", "Het <b>huis</b> is groot.", "The house is big.", "", ""],
      sentence: "Het huis is groot.",
      sentenceTranslation: "The house is big.",
      sentenceAudio: "sentence-huis",
      more: {
        glosses: ["home"],
        sentences: [{ text: "Oma's huis < 3 & klein.", translation: "Gran's house." }],
        pictures: ['<img src="huis.png">'],
        audio: ["[sound:huis.mp3]", "word-huis"],
        fields: ["van oma"],
      },
    });
    const { bytes } = await writeAnkiPackage(inp, create);
    const note = (await readAnkiPackage(bytes, open)).notes.find((n) => n.id === 102)!;
    expect(note.fields).toEqual([
      "het huis",
      "house",
      "Oma's huis &lt; 3 &amp; klein.<br>Het <b>huis</b> is groot.",
      "Gran's house.<br>The house is big.",
      "home<br>van oma",
      '<img src="huis.png"> [sound:huis.mp3]',
    ]);
  });

  it("further sentences come back as sentences, each with its own English, and texts as texts", async () => {
    const starter = { rank: 100, word: "huis", pos: "noun", article: "het", gloss: "house" };
    const more = {
      sentences: [
        { text: "Mijn huis." },
        { text: "Ons huis. Het is oud.", translation: "Our house. It is old." },
        { text: "Een ander huis.", translation: "Another house." },
      ],
      fields: ["home", "van oma", "kapot"],
    };
    let kept: NativeNote = {
      ...input().notes[1]!,
      fields: ["het huis", "house", "Het huis is groot.", "The house is big.", "", ""],
      sentence: "Het huis is groot.",
      sentenceTranslation: "The house is big.",
      sentenceAudio: "sentence-huis",
      more,
    };
    for (let round = 0; round < 4; round++) {
      const inp = input();
      inp.notes[1] = kept;
      const { bytes } = await writeAnkiPackage(inp, create);
      const col = await readAnkiPackage(bytes, open);
      const { events } = await buildNativeImport(
        col,
        col.decks.map((d) => d.name),
        { lang: "nl", origin: "apkg" },
      );
      const back = events.flatMap((e) => e.notes).find((n) => n.id === 102)!;
      const { note } = (await convertWordNote(back, starter, undefined))!;
      expect(note.more).toEqual({
        ...more,
        sentences: [
          ...more.sentences,
          { text: "Het huis is groot.", translation: "The house is big." },
        ],
      });
      // The starter's own sentence is ours again.
      kept = { ...kept, more: { ...note.more!, sentences: note.more!.sentences!.slice(0, 3) } };
    }
  });

  it("puts the learner's own sentence of a card first, also when ours is the further one", async () => {
    const inp = input();
    Object.assign(inp.notes[1]!, {
      fields: ["huis", "house", "Mijn huis.", "", "", ""],
      sentence: "Mijn huis.",
      more: { sentences: [{ text: "Het huis is groot." }] },
    });
    const { bytes } = await writeAnkiPackage(inp, create);
    const note = (await readAnkiPackage(bytes, open)).notes.find((n) => n.id === 102)!;
    expect(note.fields[2]).toBe("Mijn huis.<br>Het huis is groot.");
  });

  it.each([
    [
      ["Betekenis", "Woord"],
      ["my shed", "schuurtje"],
    ],
    [
      ["Zin", "Betekenis", "Woord"],
      ["Mijn schuurtje.", "my shed", "schuurtje"],
    ],
    [["Woord"], ["schuurtje"]],
  ])(
    "a word has the same key after its file comes in elsewhere, fields %j",
    async (names, fields) => {
      const inp = input();
      const type = {
        ...VUURTOREN_NOTETYPE,
        id: "anki:77",
        name: "Mine",
        fields: names,
        vocab: { word: "Woord", ...(names.length > 1 ? { gloss: "Betekenis" } : {}) },
      };
      inp.notetypes.push(type);
      Object.assign(inp.notes[1]!, {
        notetypeId: type.id,
        fields,
        key: "schuurtje",
        more: { glosses: ["small shed"], sentences: [{ text: "Ons schuurtje." }], fields: ["oma"] },
      });
      const { bytes } = await writeAnkiPackage(inp, create);
      const col = await readAnkiPackage(bytes, open);
      const { events } = await buildNativeImport(
        col,
        col.decks.map((d) => d.name),
        { lang: "nl", origin: "apkg" },
      );
      const note = events.flatMap((e) => e.notes).find((n) => n.id === 102)!;
      expect(note.key).toBe("schuurtje");
      expect(note.fields[names.indexOf("Woord")]).toBe("schuurtje");
    },
  );

  it("keeps the FSRS memory in the card's data and the parameters in the deck preset", async () => {
    const inp = input();
    const params = Array.from({ length: 21 }, (_, i) => i / 10);
    const { bytes } = await writeAnkiPackage({ ...inp, params }, create);
    const db = new DatabaseSync(":memory:");
    db.deserialize(unzipSync(bytes)["collection.anki21"]!);
    const data = JSON.parse(
      String((db.prepare("SELECT data FROM cards WHERE id = 201").get() as { data: string }).data),
    );
    expect(data.s).toBeCloseTo(inp.schedule.stability, 3);
    expect(data.d).toBeCloseTo(inp.schedule.difficulty, 2);
    expect(data.dr).toBe(0.85);
    const dconf = JSON.parse(
      String((db.prepare("SELECT dconf FROM col").get() as { dconf: string }).dconf),
    );
    expect(
      Object.values(dconf).every((c) => (c as { fsrsParams6: number[] }).fsrsParams6.length === 21),
    ).toBe(true);
    // Unique revlog ids, a stable guid per note.
    const guids = db.prepare("SELECT guid FROM notes ORDER BY id").all() as { guid: string }[];
    expect(guids.map((g) => g.guid)).toEqual(["vuurtoren2t", "vuurtoren2u", "vuurtoren2v"]);
  });
});

it("the intervals Anki shows count the days where each answer was given", () => {
  // Noon and 23:30 in New York: one study day there, two by the UTC date.
  const at = [Date.UTC(2026, 2, 2, 17), Date.UTC(2026, 2, 3, 4, 30), Date.UTC(2026, 2, 9, 17)];
  const ends = [Date.UTC(2026, 2, 3, 9), Date.UTC(2026, 2, 3, 9), Date.UTC(2026, 2, 10, 8)];
  let s: CardSchedule | undefined;
  const given: number[] = [];
  const reviews = at.map((t, i): CardReview => {
    s = answerCard(s, i ? 3 : 4, t, ctx, ends[i]!);
    given.push(s.scheduledDays);
    return {
      cardId: 1,
      at: t,
      rating: i ? 3 : 4,
      kind: "review",
      durationMs: 0,
      notBefore: ends[i]!,
    };
  });
  const days = (list: CardReview[]) => revlogRows(list, DEFAULT_DECK_OPTIONS, []).map((r) => r.ivl);
  expect(days(reviews)).toEqual(given);
  expect(
    days(reviews.map((r) => ({ ...r, notBefore: undefined }) as unknown as CardReview)),
  ).not.toEqual(given);
});
