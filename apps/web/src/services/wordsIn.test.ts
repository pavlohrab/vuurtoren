/**
 * Words move in in one step (spec S65): they become Vuurtoren words, a word has one card with every
 * answer, and the move can stop anywhere and go on.
 */
import { VUURTOREN_NOTETYPE } from "@app/anki";
import { type NativeNote, contentOf, wordsHere } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it } from "vitest";
import {
  collection,
  closeAll,
  keysOf,
  manyWords,
  NOW,
  setup,
  sync,
  wordsOf,
} from "./wordsInTestKit.js";

afterEach(closeAll);

/** A word the learner added while reading. */
const own = (id: number, note: Partial<NativeNote>, position = -1): AppEvent => ({
  type: "NativeNotesAdded",
  lang: "nl",
  origin: "vuurtoren",
  notetypes: [VUURTOREN_NOTETYPE],
  notes: [{ id, notetypeId: VUURTOREN_NOTETYPE.id, fields: [note.key!], tags: [], ...note }],
  cards: [{ id: id + 1, noteId: id, ord: 0, deck: "Vuurtoren::Nl", position }],
});
const types = async (kit: { repo: Awaited<ReturnType<typeof setup>>["repo"] }) =>
  (await kit.repo.exportEvents()).map((e) => e.event.type);

describe("moving words in", () => {
  it("one step: ordinary words, one card each, the start level, native mode", async () => {
    const s = await setup({
      anki: collection({ kat: 12, hond: 4 }),
      starter: ["kat", "hond", "huis"],
      answered: { kat: 2 },
    });
    const r = await s.live.moveFromAnki();
    expect(r).toMatchObject({ words: 2, merged: 2, other: 0 });
    const words = await wordsOf(s.repo);
    expect(words.map((n) => [n.key, n.answers, n.ordinary, n.cards.length])).toEqual([
      ["hond", 4, true, 1],
      ["huis", 0, true, 1],
      ["kat", 14, true, 1],
    ]);
    expect([wordsHere(s.profile()), s.profile().starterFrom]).toEqual([true, 1]);
    expect(s.anki.writes).toEqual([]);
  });

  it("two of our meanings are two cards", async () => {
    const s = await setup({
      anki: collection({
        bank: [
          ["bench", 5],
          ["bank", 3],
        ],
      }),
    });
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 2, merged: 0 });
    expect(keysOf(await s.repo.nativeWordNotes("nl"), "bank")).toHaveLength(2);
  });

  it("a meaning the dictionary numbers has its own card, and not one our card says", async () => {
    const s = await setup({
      anki: collection({
        // The starter's card says "bicycle". "bike" is the same meaning in the dictionary.
        fiets: [
          ["bike", 2],
          ["exercise machine", 3],
        ],
        // In no list: the first meaning is the word's own.
        zeis: [
          ["scythe", 2],
          ["grim reaper", 1],
          ["the Grim Reaper", 4],
        ],
      }),
      starter: ["fiets"],
      server: { fiets: ["bicycle, bike", "exercise machine"], zeis: ["scythe", "grim reaper"] },
    });
    await s.live.moveFromAnki();
    expect((await wordsOf(s.repo)).map((w) => [w.key, w.answers])).toEqual([
      ["fiets", 2],
      ["fiets~exercise-machine", 3],
      ["zeis", 2],
      ["zeis~grim-reaper", 5],
    ]);
  });

  it("a card of the learner's own holds the meaning it says", async () => {
    const s = await setup({
      anki: collection({ bank: [["river bank", 3]], zeis: [["reaper", 2]] }),
      events: [
        own(900, { key: "bank", gloss: "river bank" }),
        own(910, { key: "zeis~reaper", gloss: "reaper" }),
      ],
      server: { bank: ["bench", "river bank"], zeis: ["scythe"] },
    });
    await s.live.moveFromAnki();
    expect((await wordsOf(s.repo)).map((w) => [w.key, w.answers])).toEqual([
      ["bank", 3],
      ["zeis~reaper", 2],
    ]);
  });

  it("a meaning in other words is the same word, and stays on the card", async () => {
    const s = await setup({
      anki: collection({ fiets: [["my old bicycle thing", 5]] }),
      starter: ["fiets"],
    });
    await s.live.moveFromAnki();
    const [n, ...rest] = (await wordsOf(s.repo)).filter((x) => x.key === "fiets");
    expect(rest).toEqual([]);
    expect(n!.note.more!.glosses).toContain("my old bicycle thing");
  });

  it("a deck with 0 new a day in Anki limits nothing", async () => {
    const s = await setup({
      anki: collection({ kat: 0, hond: 0 }, { newPerDay: 0 }),
    });
    await s.live.moveFromAnki();
    const decks = await s.repo.nativeDecks("nl", NOW);
    expect(decks.find((d) => d.name === "Dutch")!.options.newPerDay).toBe(0);
    const fresh = (await s.repo.nativeFresh("nl")).flatMap((c) => c.key ?? []);
    expect(fresh.sort()).toEqual(["hond", "kat"]);
  });

  it("a sentence note stays in Review, a rare word waits for the server", async () => {
    const s = await setup({
      anki: collection({ "vergeet-me-nietje": 3 }, { sentences: 2 }),
      server: "off",
    });
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 0, other: 3 });
    expect((await wordsOf(s.repo)).map((w) => [w.answers, w.ordinary])).toEqual([[3, false]]);

    // At the next start it is still away, and later it is there.
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: true });
    s.server({ "vergeet-me-nietje": ["forget-me-not"] });
    expect(await s.live.finishWords()).toEqual({ done: 1, merged: 0, waiting: false });
    expect(await wordsOf(s.repo)).toMatchObject([
      { key: "vergeet-me-nietje", answers: 3, ordinary: true, note: { gloss: "forget-me-not" } },
    ]);
  });

  it("asks once about words no dictionary has, and never without a rest of a move", async () => {
    const s = await setup({
      anki: collection({
        blorp: [
          ["?", 1],
          ["a noise", 2],
        ],
      }),
    });
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 0, other: 2, merged: 1 });
    expect((await wordsOf(s.repo)).map((w) => w.answers)).toEqual([3]);
    s.calls.length = 0;
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: false });
    await s.live.finishWords();
    expect(s.calls.length).toBeLessThanOrEqual(1);
  });

  it("leaves someone who kept their Anki words as they were in 0.4.x alone", async () => {
    const anki = collection({ kat: 2 });
    const s = await setup({ anki, server: "off" });
    // As 0.4.9 stored a move: the notes, and no more.
    await s.live.moveFromAnki();
    const added = (await s.repo.exportEvents()).filter((e) => e.event.type === "NativeNotesAdded");
    const old = await setup({ mode: "native", events: added.map((e) => e.event) });
    expect(await old.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: false });
    expect((await wordsOf(old.repo)).map((w) => w.ordinary)).toEqual([false]);
    // The step in Settings is there for them, and merges too.
    await old.repo.append(own(900, { key: "kat", gloss: "cat" }));
    expect(await old.live.convertAnkiWords()).toBe(1);
    expect((await wordsOf(old.repo)).map((w) => [w.key, w.answers, w.ordinary])).toEqual([
      ["kat", 2, true],
    ]);
  });

  it("says how many cards are due a day in the next two weeks", async () => {
    // Every card has an interval of 10 days and was answered 2 days ago; the held one is not due.
    const words = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`woord${i}`, 2]));
    const held = { fields: ["rust", "rest"], answers: [2], suspended: true };
    const s = await setup({ anki: collection(words, { notes: [held] }) });
    expect(await s.live.moveFromAnki()).toMatchObject({ dueADay: 2 });
    // Cards past their date come today.
    const late = Array.from({ length: 14 }, (_, i) => ({
      fields: [`laat${i}`, "late"],
      answers: [2],
      last: 40,
    }));
    const t = await setup({ anki: collection(words, { notes: late }) });
    expect(await t.live.moveFromAnki()).toMatchObject({ dueADay: 3 });
  });
});

describe("nothing is lost", () => {
  it("a duplicate on both sides, each with answers, a picture and a hold", async () => {
    const s = await setup({
      starter: ["kat"],
      answered: { kat: 2 },
      anki: collection(
        {},
        {
          notes: [
            {
              fields: ["kat", "pussy cat", "Mijn kat Bram.", '<img src="bram.jpg"> van oma'],
              answers: [3, 2],
              tags: ["huisdier"],
              suspended: true,
            },
            {
              fields: [
                "de kat",
                "tomcat",
                "De kat van de buren.[sound:kat.mp3]",
                '<img src="b.png">',
              ],
              answers: [4],
            },
          ],
        },
      ),
    });
    const held = (await wordsOf(s.repo))[0]!.cards[0]!;
    await s.repo.append({
      type: "NativeCardsChanged",
      lang: "nl",
      reason: "known",
      changes: [{ cardId: held.id, suspended: true }],
    });
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 1, merged: 1, other: 0 });
    const [kat, ...rest] = await wordsOf(s.repo);
    expect(rest).toEqual([]);
    expect(kat!.answers).toBe(3 + 2 + 4 + 2);
    expect(kat!.note.tags).toContain("huisdier");
    const has = contentOf(kat!.note);
    expect(has.glosses).toEqual(expect.arrayContaining(["cat", "pussy cat", "tomcat"]));
    const sentences = has.sentences.map((x) => x.text);
    expect(sentences).toEqual(expect.arrayContaining(["Mijn kat Bram.", "De kat van de buren."]));
    expect(has.pictures.join()).toMatch(/bram\.jpg.*b\.png|b\.png.*bram\.jpg/);
    expect(has.audio).toContain("[sound:kat.mp3]");
    expect(kat!.note.more!.fields).toContain("van oma");
    // Dutch to English was answered on a card that was not on hold, the other way was.
    expect(kat!.cards.map((c) => [c.ord, c.suspended ?? false])).toEqual([
      [0, false],
      [1, true],
    ]);
    const files = await s.repo.nativeMedia("nl", ["bram.jpg", "b.png", "kat.mp3"]);
    expect(Object.keys(files).sort()).toEqual(["b.png", "bram.jpg", "kat.mp3"]);
    // The learner's own answers were only here: a backup went out before the first merge.
    expect(s.backups).toHaveLength(1);
  });

  it("a word that is on hold everywhere stays on hold", async () => {
    const s = await setup({
      starter: ["kat"],
      anki: collection({}, { notes: [{ fields: ["kat", "cat"], answers: [3], suspended: true }] }),
    });
    await s.live.moveFromAnki();
    expect((await wordsOf(s.repo))[0]!.cards).toMatchObject([{ suspended: true }]);
    expect(s.backups).toEqual([]);
  });

  it("a cloze note, also one with a word, and a note without a word stay as they are", async () => {
    const s = await setup({
      starter: ["kat"],
      anki: collection(
        { kat: 1 },
        {
          sentences: 1,
          notes: [
            {
              model: "cloze",
              fields: ["De {{c1::kat}} slaapt.", "x"],
              answers: [3],
              suspended: true,
            },
            { fields: ["", "no word", "", '<img src="a.jpg">'], answers: [2] },
          ],
        },
      ),
    });
    // A cloze note that has a word, as an import with the language server can make it.
    const before = (await s.repo.nativeCollection("nl", [])).notes.length;
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 1, other: 3 });
    const col = await s.repo.nativeCollection("nl", []);
    expect(col.notes).toHaveLength(before + 3);
    const cloze = col.notes.find((n) => n.fields[0]!.includes("{{c1::"))!;
    expect(cloze.fields).toEqual(["De {{c1::kat}} slaapt.", "x"]);
    expect(col.cards.find((c) => c.noteId === cloze.id)!.suspended).toBe(true);
    const empty = col.notes.find((n) => n.fields[1] === "no word")!;
    expect(empty.fields[3]).toBe('<img src="a.jpg">');
    expect(col.reviews).toHaveLength(1 + 3 + 2);

    const type = { ...col.notetypes.find((t) => t.kind === "cloze")!, vocab: { word: "Tekst" } };
    await s.repo.append({
      type: "NativeNotesAdded",
      lang: "nl",
      origin: "anki",
      notetypes: [{ ...type, id: "anki:9" }],
      notes: [{ id: 77, notetypeId: "anki:9", fields: ["{{c1::kat}}"], tags: [], key: "kat" }],
      cards: [{ id: 78, noteId: 77, ord: 0, deck: "Dutch", position: 0 }],
    });
    expect(await s.live.mergeWords()).toMatchObject({ merged: 0 });
    expect(keysOf(await s.repo.nativeWordNotes("nl"), "kat")).toHaveLength(2);
  });

  it("a word the learner put first stays first", async () => {
    const s = await setup({
      anki: collection({ kat: 0 }),
      starter: ["kat"],
      events: [own(900, { key: "kat", gloss: "cat" }, -5)],
    });
    await s.live.moveFromAnki();
    expect((await wordsOf(s.repo)).map((w) => w.cards.map((c) => c.position))).toEqual([[-5]]);
  });

  it("merging a near pair in Settings keeps the answers and content of both", async () => {
    const s = await setup({
      mode: "native",
      events: [
        own(900, { key: "fiets", gloss: "bike" }),
        own(910, { key: "fietsen", gloss: "bikes", sentence: "Twee fietsen." }),
      ],
    });
    await s.live.answerReview(901, 3, 1000);
    s.tick(60_000);
    await s.live.answerReview(911, 3, 1000);
    const { merged, pairs } = await s.live.mergeWords();
    expect([merged, pairs.length]).toEqual([0, 1]);
    await s.live.mergePair(pairs[0]!);
    const [word, ...rest] = await wordsOf(s.repo);
    expect(rest).toEqual([]);
    expect(word!.answers).toBe(2);
    expect(contentOf(word!.note).glosses.sort()).toEqual(["bike", "bikes"]);
    // Once more, as "Merge all" can when a pair went into another one before: nothing to do.
    await s.live.mergePair(pairs[0]!);
    expect((await wordsOf(s.repo))[0]!.answers).toBe(2);
  });
});

describe("a move that stops", () => {
  // Half of the words are in the dictionary, so there are two events of new words.
  const known = Object.fromEntries(Object.keys(manyWords(320)).map((w) => [w, [`the ${w}`]]));
  const all = {
    anki: () => collection({ ...manyWords(600), kat: 3, hond: 2 }),
    starter: ["kat"],
    server: known,
  };

  it("stopped halfway, the next start goes on", async () => {
    // The events of a whole move, to stop at each of them.
    const whole = await setup({ ...all, anki: all.anki() });
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const end = await wordsOf(whole.repo);
    const events = (await types(whole)).length - start;
    expect(events).toBeGreaterThan(5);
    for (let n = 0; n < events; n++) {
      const s = await setup({ ...all, anki: all.anki(), failAfterEvents: n });
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      // The words are not here yet, unless the last event (the profile) went in.
      expect(wordsHere(s.profile()) && n < events - 1).toBe(false);
      s.failAfter(Infinity);
      expect(await s.live.moveFromAnki()).toMatchObject({ alreadyHad: 0, words: 322 });
      expect(await wordsOf(s.repo)).toEqual(end);
      expect(wordsHere(s.profile())).toBe(true);
    }
  });

  it("Anki closed while it is read: nothing is stored, and the next run has it all", async () => {
    for (const action of ["notesInfo", "cardsInfo", "getReviewsOfCards", "retrieveMediaFile"]) {
      const s = await setup({
        anki: collection(
          {},
          { notes: [{ fields: ["kat", "cat", '<img src="a.jpg">'], answers: [3] }] },
        ),
      });
      const before = await types(s);
      s.anki.closed.add(action);
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      expect(await types(s)).toEqual(before);
      s.anki.closed.clear();
      expect(await s.live.moveFromAnki()).toMatchObject({ words: 1 });
    }
  });

  it("a file import that stopped goes on by itself at the next start", async () => {
    const kit = { ...all, mode: "native" as const };
    const whole = await setup({ ...kit, anki: all.anki() });
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const end = await wordsOf(whole.repo);
    const steps = (await types(whole)).slice(start);
    // Stopped at every event once all of the words are stored.
    const first = steps.indexOf("NativeNotesConverted");
    const last = steps.lastIndexOf("NativeCardsMerged");
    expect(last).toBeGreaterThan(first);
    for (let n = first; n <= last; n++) {
      const s = await setup({ ...kit, anki: all.anki(), failAfterEvents: n });
      await expect(s.live.moveFromAnki()).rejects.toThrow();
      s.failAfter(Infinity);
      await s.live.finishWords();
      expect(await wordsOf(s.repo)).toEqual(end);
      // Done: the next start has nothing to do.
      const events = (await types(s)).length;
      await s.live.finishWords();
      expect((await types(s)).length).toBe(events);
    }
  });

  it("a second run changes nothing", async () => {
    const s = await setup({ ...all, anki: all.anki() });
    await s.live.moveFromAnki();
    const before = await wordsOf(s.repo);
    expect(await s.live.moveFromAnki()).toMatchObject({ merged: 0, words: 322, other: 280 });
    expect(await wordsOf(s.repo)).toEqual(before);
    await s.repo.rebuild();
    expect(await wordsOf(s.repo)).toEqual(before);
  });
});

describe("two devices that move the same collection", () => {
  it.each(["a", "b"] as const)("one card a word with all answers (%s first)", async (first) => {
    const anki = () =>
      collection({
        kat: [
          ["cat", 3],
          ["pussy cat", 6],
        ],
        bank: [
          ["bank", 2],
          ["couch", 1],
        ],
        zeis: [
          ["scythe", 2],
          ["reaper", 4],
        ],
      });
    const a = await setup({
      deviceId: "a",
      anki: anki(),
      starter: ["kat", "bank"],
      answered: { kat: 2 },
      server: { zeis: ["scythe", "reaper"] },
    });
    // The other one has no language server, and a word of its own.
    const b = await setup({
      deviceId: "b",
      anki: anki(),
      starter: ["kat"],
      events: [own(900, { key: "kat", gloss: "kitty" })],
      server: "off",
    });
    for (const d of first === "a" ? [a, b] : [b, a]) await d.live.moveFromAnki();
    await sync(a, b);
    for (const d of [a, b]) {
      await d.live.finishWords();
      const words = await wordsOf(d.repo);
      expect(words.map((w) => [w.key, w.answers, w.cards.length])).toEqual([
        ["bank", 1, 1],
        ["bank~a-bank-financial-institution", 2, 1],
        ["kat", 11, 1],
        ["zeis", 2, 1],
        ["zeis~reaper", 4, 1],
      ]);
      expect(words.every((w) => w.ordinary)).toBe(true);
      const kat = contentOf(words.find((w) => w.key === "kat")!.note).glosses;
      expect(kat).toEqual(expect.arrayContaining(["cat", "pussy cat", "kitty"]));
    }
    await sync(a, b);
    expect(await wordsOf(b.repo)).toEqual(await wordsOf(a.repo));
    const before = await wordsOf(a.repo);
    await a.repo.rebuild();
    expect(await wordsOf(a.repo)).toEqual(before);
  });
});
