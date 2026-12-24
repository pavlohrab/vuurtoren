import type { NativeCard, NativeNote, NativeNotetype } from "@app/core";
import { describe, expect, it } from "vitest";
import {
  RARER_DECK,
  convertWordNote,
  convertedPosition,
  keyOfMeaning,
  picturesOf,
  rarerGroupOf,
  wordsToConvert,
} from "./convert.js";
import { VUURTOREN_NOTETYPE } from "./native.js";
import { starterDeck } from "./starter.js";

const BASIC: NativeNotetype = {
  id: "1",
  name: "Basic",
  kind: "standard",
  fields: ["Front", "Back", "Picture"],
  templates: [{ name: "Card 1", front: "{{Front}}", back: "{{Back}}" }],
  css: "",
  vocab: { word: "Front", gloss: "Back" },
};
const CLOZE: NativeNotetype = { ...BASIC, id: "2", kind: "cloze", fields: ["Text"] };

const note = (id: number, fields: string[], key?: string, type = "1"): NativeNote => ({
  id,
  notetypeId: type,
  fields,
  tags: ["dutch"],
  ...(key ? { key } : {}),
});
const card = (id: number, noteId: number, ord = 0): NativeCard => ({
  id,
  noteId,
  ord,
  deck: "Dutch::Week 3",
  position: id,
});

describe("Anki words to Vuurtoren words", () => {
  const fiets = note(10, ["fiets", "bike", '<img src="fiets.jpg">'], "fiets");
  const col = {
    notetypes: [BASIC, CLOZE],
    notes: [
      fiets,
      note(20, ["{{c1::Ik}} loop."], undefined, "2"),
      note(30, ["Ik ga naar huis.", "I go home."]),
      note(40, ["huis", "house"], "huis"),
    ],
    cards: [card(11, 10), card(21, 20), card(31, 30), card(41, 40), card(42, 40, 2)],
  };

  it("takes word notes only, with one or two templates", () => {
    const words = wordsToConvert(col);
    expect(words.map((w) => w.key)).toEqual(["fiets"]);
    expect(words[0]).toMatchObject({ word: "fiets", gloss: "bike", hasPicture: true });
  });

  it("leaves Vuurtoren's own words alone", () => {
    const own = note(50, ["de kat", "cat"], "kat", VUURTOREN_NOTETYPE.id);
    const words = wordsToConvert({
      notetypes: [VUURTOREN_NOTETYPE],
      notes: [own],
      cards: [card(51, 50)],
    });
    expect(words).toEqual([]);
  });

  it("makes a starter word the starter's note, keeping the id, tags and picture", async () => {
    const c = await convertWordNote(
      fiets,
      {
        rank: 120,
        word: "fiets",
        pos: "noun",
        article: "de",
        gloss: "bike, bicycle",
        sentence: "Ik ga met de fiets naar mijn werk.",
      },
      undefined,
    );
    expect(c!.deck).toBe(starterDeck(1));
    expect(c!.note).toMatchObject({
      id: 10,
      tags: ["dutch"],
      notetypeId: VUURTOREN_NOTETYPE.id,
      key: "fiets",
      article: "de",
      gloss: "bike, bicycle",
    });
    expect(c!.note.fields[0]).toBe("de fiets");
    expect(c!.note.fields[2]).toContain("fiets");
    expect(c!.note.fields.at(-1)).toBe('<img src="fiets.jpg">');
    expect(c!.note.audio).toMatch(/^word-/);
  });

  it("makes a rarer word from the dictionary, into Rarer words", async () => {
    const zeis = note(60, ["zeis", "scythe"], "zeis");
    const c = await convertWordNote(zeis, undefined, { gloss: "scythe", article: "de", zipf: 2.4 });
    expect(c!.deck).toBe(RARER_DECK);
    expect(c!.note).toMatchObject({ id: 60, key: "zeis", zipf: 2.4, article: "de" });
    expect(c!.note.fields.slice(0, 2)).toEqual(["de zeis", "scythe"]);
  });

  it("keeps a word no one knows an Anki card", async () => {
    expect(await convertWordNote(note(70, ["blorp", "?"], "blorp"), undefined, undefined)).toBe(
      null,
    );
  });

  it("finds pictures, groups rarer words and orders the new queue", () => {
    expect(picturesOf(["a <img src='x.png'> b", "<IMG SRC=y.jpg>"])).toBe(
      "<img src='x.png'> <IMG SRC=y.jpg>",
    );
    expect([3.7, 3.2, 1.5].map(rarerGroupOf)).toEqual(["5,000–10,000", "10,000–20,000", "rarer"]);
    expect(convertedPosition(120, undefined)).toBe(120);
    expect(convertedPosition(undefined, 3.5)).toBeLessThan(convertedPosition(undefined, 2));
  });

  const bank = {
    rank: 579,
    word: "bank",
    pos: "noun",
    article: "de",
    gloss: "couch, sofa",
    second: {
      gloss: "bank",
      sense: "a bank (financial institution)",
      sentence: "Ik haal geld bij de bank.",
      translation: "I get money from the bank.",
      mark: [20, 24] as [number, number],
    },
  };
  const SECOND = "bank~a-bank-financial-institution";

  it("gives a meaning of ours its key, and any other one the word's own", () => {
    const ours = [
      { key: "bank", gloss: "couch, sofa" },
      { key: SECOND, gloss: "a bank (financial institution)" },
      { key: "bank~to-lean", gloss: "to lean, sofa" },
    ];
    const keyFor = (gloss?: string) =>
      keyOfMeaning({ ...note(1, ["bank"], "bank"), ...(gloss ? { gloss } : {}) }, ours);
    expect(keyFor("The Bank")).toBe(SECOND);
    expect(keyFor("bank (for money)")).toBe(SECOND);
    expect(keyFor("lean")).toBe("bank~to-lean");
    expect(keyFor("sofa")).toBe("bank");
    expect(keyFor("a couch / sofa")).toBe("bank");
    expect(keyFor("grandma's thing")).toBe("bank");
    expect(keyFor(undefined)).toBe("bank");
    expect(keyFor("( )")).toBe("bank");
  });

  it("keeps what the Anki note said, had recorded and had in other fields", async () => {
    const own: NativeNote = {
      ...note(
        10,
        [
          "de fiets",
          "my old bike",
          '<img src="a.jpg">[sound:oma.mp3]',
          "Mijn <b>fiets</b> is stuk.",
        ],
        "fiets",
      ),
      gloss: "my old bike",
      sentence: "Mijn fiets is stuk.",
      sentenceTranslation: "My bike is broken.",
      aliases: ["fietsen"],
      more: { glosses: ["wheels"], fields: ["van oma"] },
    };
    own.fields.push("bought in 1998");
    const starter = { rank: 1083, word: "fiets", pos: "noun", article: "de", gloss: "bicycle" };
    const { note: made, position } = (await convertWordNote(own, starter, undefined))!;
    expect(made.gloss).toBe("bicycle");
    expect(made.aliases).toEqual(["fietsen"]);
    expect(made.more).toEqual({
      glosses: ["my old bike", "wheels"],
      sentences: [{ text: "Mijn fiets is stuk.", translation: "My bike is broken." }],
      audio: ["[sound:oma.mp3]"],
      fields: ["van oma", "bought in 1998"],
    });
    expect(picturesOf(made.fields)).toBe('<img src="a.jpg">');
    expect(position).toBe(1083);
  });

  it("keeps a field in the learner's own form of the word", async () => {
    const own: NativeNote = { ...note(11, ["fietsen", "bike"], "fiets"), aliases: ["fietsen"] };
    const starter = { rank: 1083, word: "fiets", pos: "noun", article: "de", gloss: "bicycle" };
    const { note: made } = (await convertWordNote(own, starter, undefined))!;
    expect(made.more!.fields).toContain("fietsen");
  });

  it("does not keep a line of a field twice", async () => {
    const own: NativeNote = {
      ...note(12, ["fiets", "bike", "Mijn fiets.<br>Een oude fiets.", ""], "fiets"),
      sentence: "Mijn fiets.",
    };
    const starter = { rank: 1083, word: "fiets", pos: "noun", article: "de", gloss: "bicycle" };
    const { note: made } = (await convertWordNote(own, starter, undefined))!;
    expect(made.more).toMatchObject({
      sentences: [{ text: "Mijn fiets." }],
      fields: ["bike", "Een oude fiets."],
    });
  });

  it("makes the starter's second meaning its own note, a level later", async () => {
    const c = await convertWordNote(note(80, ["bank", "bank"], "bank"), bank, undefined, {
      key: SECOND,
      gloss: "a bank (financial institution)",
    });
    expect(c).toMatchObject({
      deck: starterDeck(3),
      position: 1079,
      note: { id: 80, key: SECOND, gloss: "bank", sentence: "Ik haal geld bij de bank." },
    });
  });

  it("makes another meaning of the dictionary a word after the levels", async () => {
    const c = await convertWordNote(
      note(81, ["bank", "shoal"], "bank"),
      bank,
      { gloss: "bench", zipf: 5 },
      { key: "bank~shoal", gloss: "shoal (in the sea)" },
    );
    expect(c!.deck).toBe(RARER_DECK);
    expect(c!.note).toMatchObject({ id: 81, key: "bank~shoal", gloss: "shoal (in the sea)" });
    expect(c!.note.fields[0]).toBe("de bank");
    // It is no rare word: the list of rarer words has it under no frequency.
    expect(c!.note.zipf).toBeUndefined();
    expect(c!.position).toBeGreaterThan(10_000);
  });
});
