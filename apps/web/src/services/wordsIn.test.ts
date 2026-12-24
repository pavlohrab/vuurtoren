/**
 * Words move in in one step (spec S65): they become Vuurtoren words, a word has one card with every
 * answer, and the move can stop anywhere and go on.
 */
import { createHash } from "node:crypto";
import { VUURTOREN_NOTETYPE, cleanField, readAnkiPackage } from "@app/anki";
import { type NativeNote, contentOf, wordsHere } from "@app/core";
import type { AppEvent } from "@app/db";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MoveStopped } from "./errors.js";
import {
  collection,
  closeAll,
  deckFile,
  importFile,
  keysOf,
  manyWords,
  NOW,
  nodeSqlite,
  setup,
  storedBy04x,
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

  it("stops before it stores anything when the words turn out to live elsewhere", async () => {
    const s = await setup({ anki: collection({ kat: 12 }) });
    const before = await types(s);
    await expect(s.live.moveFromAnki(undefined, async () => true)).rejects.toThrow(MoveStopped);
    expect(await types(s)).toEqual(before);
  });

  it("stops before the profile when that turns out while the words move in", async () => {
    const s = await setup({ anki: collection({ kat: 12, hond: 4 }) });
    let asked = 0;
    await expect(s.live.moveFromAnki(undefined, async () => ++asked > 1)).rejects.toThrow(
      MoveStopped,
    );
    // What was copied stays, and no screen shows it while the words are in Anki.
    expect(await types(s)).toContain("NativeNotesAdded");
    expect((await types(s)).filter((t) => t === "LanguageProfileSet")).toHaveLength(1);
    expect(wordsHere(s.profile())).toBe(false);
    // The next start of the app leaves it alone too, and a move that is asked for finishes.
    await s.live.finishWords();
    expect(wordsHere(s.profile())).toBe(false);
    await s.live.moveFromAnki();
    expect(wordsHere(s.profile())).toBe(true);
    expect((await wordsOf(s.repo)).map((n) => [n.key, n.answers])).toEqual([
      ["hond", 4],
      ["kat", 12],
    ]);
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
    // A backup went out before the first merge.
    expect(s.backups).toHaveLength(1);
  });

  it("from Anki to Vuurtoren to Anki: every text, picture and sound of the fields comes back", async () => {
    const fields = [
      ["kat", "my cat", "Mijn eigen kat Bram.", 'van oma<img src="bram.jpg">[sound:kat.mp3]'],
      ["hond", "dog", "Mijn eigen hond.", "My own dog."],
      ["zeis", "big blade", "Een zeis van opa.", "A < B & C"],
    ];
    const s = await setup({
      starter: ["kat", "hond"],
      server: { zeis: ["scythe"] },
      anki: collection({}, { notes: fields.map((f) => ({ fields: f, answers: [2] })) }),
    });
    expect(await s.live.moveFromAnki()).toMatchObject({ words: 3 });
    const kat = (await wordsOf(s.repo)).find((n) => n.key === "kat")!;
    expect(kat.note.more!.sentences).toContainEqual({ text: "Mijn eigen kat Bram." });
    expect(kat.note.more!.fields).toContain("van oma");
    const { bytes } = await s.live.exportPackage([]);
    const back = await readAnkiPackage(bytes, nodeSqlite().open);
    const all = back.notes.map((n) => n.fields.join("\n"));
    for (const own of fields) {
      const word = own[0]!;
      const note = all.find((f) => cleanField(f.split("\n")[0]!).split(" ").at(-1) === word)!;
      const said = cleanField(note.replace(/\n/g, " "));
      for (const f of own) {
        expect(said).toContain(cleanField(f));
      }
    }
    const cat = all.find((f) => f.includes("Bram"))!;
    expect(cat).toContain('<img src="bram.jpg">');
    expect(cat).toContain("[sound:kat.mp3]");
    expect(back.media.map((m) => m.name)).toEqual(expect.arrayContaining(["bram.jpg", "kat.mp3"]));
  });

  it("a word that is on hold everywhere stays on hold", async () => {
    const s = await setup({
      starter: ["kat"],
      anki: collection({}, { notes: [{ fields: ["kat", "cat"], answers: [3], suspended: true }] }),
    });
    await s.live.moveFromAnki();
    expect((await wordsOf(s.repo))[0]!.cards).toMatchObject([{ suspended: true }]);
    expect(s.backups).toHaveLength(1);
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

describe("a word used in Vuurtoren and then in Anki", () => {
  it("answered and put on hold in Anki after its answer here: on hold here too", async () => {
    const DAY = 86_400_000;
    const s = await setup({ anki: collection({ kat: 3, hond: 2 }) });
    await s.live.moveFromAnki();
    const kat = async () => (await wordsOf(s.repo)).find((w) => w.key === "kat")!.cards[0]!;
    s.tick(5 * DAY);
    await s.live.answerReview((await kat()).id, 3, 1000);
    // Without the history, as the move is by default.
    await s.live.moveToAnki(false);
    s.anki.answered("kat", [NOW + 20 * DAY], { interval: 1, ease: 1 });
    s.anki.col.notes[0]!.suspended = true;
    s.tick(20 * DAY);
    await s.live.moveFromAnki();
    expect((await kat()).suspended).toBe(true);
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
    // More words than one event takes, so two events of new words and two of conversion. Each
    // event is one more move to stop, so not more words than that.
    const some = { ...all, anki: () => collection({ ...manyWords(340), kat: 3, hond: 2 }) };
    // The events of a whole move, to stop at each of them.
    const whole = await setup({ ...some, anki: some.anki() });
    const start = (await types(whole)).length;
    await whole.live.moveFromAnki();
    const end = await wordsOf(whole.repo);
    const steps = (await types(whole)).slice(start);
    const events = steps.length;
    expect(events).toBeGreaterThan(5);
    for (const type of ["NativeNotesAdded", "NativeNotesConverted"])
      expect(steps.filter((t) => t === type)).toHaveLength(2);
    for (let n = 0; n < events; n++) {
      const s = await setup({ ...some, anki: some.anki(), failAfterEvents: n });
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

describe("a deck file", () => {
  const file = (word: string, gloss: string, answers = 2) =>
    deckFile(
      collection(
        {},
        { notes: [{ id: 1_600_000_000_000, fields: [word, gloss, "", ""], answers: [answers] }] },
      ),
    );

  it("from someone with words in Anki: ordinary words, one card each, native mode", async () => {
    const s = await setup({ starter: ["kat", "huis"], answered: { kat: 2 } });
    const summary = await importFile(
      s,
      await deckFile(collection({ kat: 3, hond: 1 }, { sentences: 1 })),
    );
    expect(summary).toMatchObject({ words: 2, merged: 1, other: 1, changed: true });
    expect(
      (await wordsOf(s.repo)).map((w) => [w.key, w.answers, w.ordinary, w.cards.length]),
    ).toEqual([
      ["hond", 1, true, 1],
      ["huis", 0, true, 1],
      ["kat", 5, true, 1],
    ]);
    expect([wordsHere(s.profile()), s.profile().starterFrom]).toEqual([true, 1]);
    expect(s.anki.writes).toEqual([]);
  });

  describe("from someone who skipped Convert in 0.4.x", () => {
    const words = { kat: 3, hond: 2, huis: 0, zeis: 1 };
    const server = { zeis: ["scythe"], zwaluwstaart: ["dovetail"], boom: ["tree"] };
    const skipped = async (o: Partial<Parameters<typeof setup>[0]> = {}) =>
      setup({ mode: "native", server, events: await storedBy04x(collection(words)), ...o });
    const ordinary = async (s: Awaited<ReturnType<typeof setup>>) =>
      (await wordsOf(s.repo)).flatMap((w) => (w.ordinary ? [w.key] : []));

    it("only its own words become Vuurtoren words", async () => {
      const s = await skipped();
      const before = await wordsOf(s.repo);
      expect(await importFile(s, await file("boom", "tree"))).toMatchObject({ words: 1, other: 0 });
      expect(await ordinary(s)).toEqual(["boom"]);
      expect((await wordsOf(s.repo)).filter((w) => w.key !== "boom")).toEqual(before);
      // Nor at the next start, nor with the next file.
      await s.live.finishWords();
      await importFile(s, await deckFile(collection(words)));
      expect(await ordinary(s)).toEqual(["boom"]);
      // The step in Settings still takes them all.
      expect(await s.live.convertAnkiWords()).toBe(4);
      expect(await ordinary(s)).toHaveLength(5);
    });

    it("a file they already have changes nothing", async () => {
      const s = await skipped();
      const before = await wordsOf(s.repo);
      const summary = await importFile(s, await deckFile(collection(words)));
      expect(summary).toMatchObject({ alreadyHad: 4, words: 0, merged: 0, changed: false });
      expect(await wordsOf(s.repo)).toEqual(before);
    });

    it("a run after a stop leaves them out too", async () => {
      const deck = await file("boom", "tree");
      const whole = await skipped();
      const start = (await types(whole)).length;
      await importFile(whole, deck);
      const end = await wordsOf(whole.repo);
      const steps = (await types(whole)).slice(start);
      // The word and the file's FSRS parameters are one write, stored both or not at all.
      expect(steps.slice(0, 2)).toEqual(["NativeNotesAdded", "FsrsParamsSet"]);
      expect(steps.length).toBeGreaterThan(2);
      for (let n = 0; n < steps.length; n++) {
        const s = await skipped();
        const before = await wordsOf(s.repo);
        s.failAfter(n);
        await expect(importFile(s, deck)).rejects.toThrow();
        s.failAfter(Infinity);
        await s.live.finishWords();
        expect(await wordsOf(s.repo)).toEqual(n < 2 ? before : end);
      }
    });

    it("a rare word of the file still comes in when the server is there", async () => {
      const s = await skipped({ server: "off" });
      await importFile(s, await file("zwaluwstaart", "dovetail"));
      expect(await ordinary(s)).toEqual([]);
      s.server(server);
      expect(await s.live.finishWords()).toMatchObject({ done: 1, waiting: false });
      expect(await ordinary(s)).toEqual(["zwaluwstaart"]);
    });
  });
});

describe("a double that arrives by sync", () => {
  /** The computer brings in kat, and the phone has a kat of its own. */
  async function twoDevices() {
    const a = await setup({ deviceId: "a", mode: "native" });
    const b = await setup({
      deviceId: "b",
      mode: "native",
      events: [own(900, { key: "kat", gloss: "kitty" })],
    });
    await b.live.answerReview(901, 3, 1000);
    await importFile(a, await deckFile(collection({ kat: 5 })));
    return { a, b };
  }

  it.each(["a", "b", "both"] as const)("is one card on both (%s starts first)", async (first) => {
    const { a, b } = await twoDevices();
    await sync(a, b);
    for (const d of [a, b]) expect(await wordsOf(d.repo)).toHaveLength(2);
    const [one, other] = first === "b" ? [b, a] : [a, b];
    expect(await one.live.finishWords()).toMatchObject({ merged: 1 });
    if (first !== "both") await sync(a, b);
    expect(await other.live.finishWords()).toMatchObject({ merged: first === "both" ? 1 : 0 });
    await sync(a, b);
    const words = await wordsOf(a.repo);
    expect(words.map((w) => [w.key, w.answers, w.cards.length])).toEqual([["kat", 6, 1]]);
    expect(contentOf(words[0]!.note).glosses).toEqual(expect.arrayContaining(["cat", "kitty"]));
    expect(await wordsOf(b.repo)).toEqual(words);
    for (const d of [a, b]) {
      await d.repo.rebuild();
      expect(await wordsOf(d.repo)).toEqual(words);
      const events = (await types(d)).length;
      expect(await d.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: false });
      expect((await types(d)).length).toBe(events);
    }
  });

  it("reads no collection when there is none", async () => {
    const s = await setup({ mode: "native", starter: ["kat", "hond"] });
    const read = vi.spyOn(s.repo, "nativeWordNotes");
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: false });
    expect(read).not.toHaveBeenCalled();
  });

  it("a word no dictionary has, beside the learner's own card of it", async () => {
    const s = await setup({ anki: collection({ blorp: 2 }) });
    await s.live.moveFromAnki();
    // The other device's card arrives.
    await s.repo.append(own(900, { key: "blorp", gloss: "a noise" }));
    expect(await s.live.finishWords()).toMatchObject({ merged: 1 });
    expect((await wordsOf(s.repo)).map((w) => [w.key, w.answers])).toEqual([["blorp", 2]]);
    s.calls.length = 0;
    await s.live.finishWords();
    expect(s.calls).toEqual([]);
  });

  it("leaves the Anki cards of someone who skipped Convert out of it", async () => {
    const s = await setup({
      mode: "native",
      events: [
        ...(await storedBy04x(collection({ kat: 2 }))),
        own(900, { key: "kat", gloss: "cat" }),
        own(910, { key: "kat", gloss: "kitty" }),
      ],
    });
    expect(await s.live.finishWords()).toMatchObject({ done: 0, merged: 1 });
    expect((await wordsOf(s.repo)).map((w) => [w.ordinary, w.answers]).sort()).toEqual([
      [false, 2],
      [true, 0],
    ]);
  });
});

describe("while the language server is away", () => {
  it("a start with a rare word waiting does not read the collection", async () => {
    const s = await setup({ anki: collection({ "vergeet-me-nietje": 3 }), server: "off" });
    await s.live.moveFromAnki();
    const read = vi.spyOn(s.repo, "nativeCollection");
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: true });
    expect(read).not.toHaveBeenCalled();
  });
});

describe("the backup before the first merge", () => {
  const both = () => ({ anki: collection({ kat: 3 }), starter: ["kat"] });

  it("is saved also when no card made here has answers, and once", async () => {
    const s = await setup(both());
    await s.live.moveFromAnki();
    expect(s.backups).toHaveLength(1);
    await s.repo.append(own(900, { key: "kat", gloss: "cat" }));
    expect(await s.live.finishWords()).toMatchObject({ merged: 1 });
    expect(s.backups).toHaveLength(1);
  });

  it("is saved by the run that goes on after a stop", async () => {
    const s = await setup({ ...both(), mode: "native" });
    // The words are stored and not converted yet.
    s.failAfter(1);
    await expect(s.live.moveFromAnki()).rejects.toThrow();
    expect(s.backups).toEqual([]);
    s.failAfter(Infinity);
    expect(await s.live.finishWords()).toMatchObject({ done: 1, merged: 1 });
    expect(s.backups).toHaveLength(1);
  });

  it("is saved before a double that came by sync is merged", async () => {
    const events = [own(900, { key: "kat" }), own(910, { key: "kat" })];
    const s = await setup({ mode: "native", events });
    await s.live.finishWords();
    expect(s.backups).toHaveLength(1);
  });

  /** Two cards for one word, as they arrive from two devices. */
  const doubles = () => ({
    mode: "native" as const,
    events: [own(900, { key: "kat" }), own(910, { key: "kat" })],
  });
  const stopped = async (s: Awaited<ReturnType<typeof setup>>) => {
    s.failAfter(0);
    await expect(s.live.finishWords()).rejects.toThrow();
    s.failAfter(Infinity);
  };

  it("a stop between the file and the merge gives one file, named once it is merged", async () => {
    const s = await setup(doubles());
    await stopped(s);
    expect(s.backups).toHaveLength(1);
    const r = await s.live.finishWords();
    expect(s.backups).toHaveLength(1);
    expect(s.backups[0]).toMatch(/^Vuurtoren-before-merge-\d{4}-\d\d-\d\d\.apkg$/);
    expect(r).toMatchObject({ merged: 1, backup: { file: s.backups[0], words: 1 } });
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 0, waiting: false });
  });

  it("three failed starts and one good one give one file", async () => {
    const s = await setup(doubles());
    for (let i = 0; i < 3; i++) await stopped(s);
    expect(await s.live.finishWords()).toMatchObject({ merged: 1 });
    expect(s.backups).toHaveLength(1);
  });

  it("a move that stopped keeps the file through the start that goes on", async () => {
    const s = await setup({ ...both(), mode: "native" });
    // Stored and converted; the merge is the event that fails.
    s.failAfter(2);
    await expect(s.live.moveFromAnki()).rejects.toThrow();
    expect(s.backups).toHaveLength(1);
    s.failAfter(Infinity);
    expect(await s.live.finishWords()).toMatchObject({
      merged: 1,
      backup: { file: s.backups[0], words: 1 },
    });
    expect(s.backups).toHaveLength(1);
  });

  it("is not named again after the move said what it joined", async () => {
    const s = await setup(both());
    await s.live.moveFromAnki();
    expect(s.backups).toHaveLength(1);
    expect(await s.live.finishWords()).not.toHaveProperty("backup");
  });

  it("merges on a device that saves no file, and names none", async () => {
    const s = await setup({ ...doubles(), noBackup: true });
    expect(await s.live.finishWords()).toEqual({ done: 0, merged: 1, waiting: false });
    expect(s.backups).toEqual([]);
    expect((await wordsOf(s.repo)).map((w) => w.cards.length)).toEqual([1]);
  });

  it("does not stop the move when it can't be saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const s = await setup({ ...both(), backupFails: true });
    expect(await s.live.moveFromAnki()).toMatchObject({ merged: 1 });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect((await wordsOf(s.repo)).map((w) => w.answers)).toEqual([3]);
  });

  const FILE = /^Vuurtoren-before-merge-\d{4}-\d\d-\d\d\.apkg$/;
  const quiet = { done: 0, merged: 0, waiting: false };

  it("the result of a move names the file, and no start says it again", async () => {
    const s = await setup(both());
    const r = await s.live.moveFromAnki();
    expect(s.backups[0]).toMatch(FILE);
    expect(r).toMatchObject({ merged: 1, backup: s.backups[0] });
    expect(await s.live.finishWords()).toEqual(quiet);
  });

  it("the result of a deck file names the file", async () => {
    const s = await setup({ starter: ["kat"] });
    const r = await importFile(s, await deckFile(collection({ kat: 3 })));
    expect(s.backups[0]).toMatch(FILE);
    expect(r).toMatchObject({ merged: 1, backup: s.backups[0] });
    expect(await s.live.finishWords()).toEqual(quiet);
  });

  it("Find words you have twice names the file", async () => {
    const s = await setup(doubles());
    const r = await s.live.mergeWords();
    expect(r).toMatchObject({ merged: 1, backup: s.backups[0] });
    expect(await s.live.finishWords()).toEqual(quiet);
  });

  it("a merged pair leaves the file for the next start to name", async () => {
    const s = await setup({
      mode: "native",
      events: [own(900, { key: "fiets" }), own(910, { key: "fietsen" })],
    });
    const { pairs } = await s.live.mergeWords();
    await s.live.mergePair(pairs[0]!);
    expect(await s.live.finishWords()).toMatchObject({ backup: { file: s.backups[0], words: 1 } });
  });

  it("no result names a file when none was saved", async () => {
    const moved = await setup({ ...both(), noBackup: true });
    expect(await moved.live.moveFromAnki()).not.toHaveProperty("backup");
    const found = await setup({ ...doubles(), noBackup: true });
    expect(await found.live.mergeWords()).not.toHaveProperty("backup");
  });
});

describe("English to Dutch cards", () => {
  const held = async (s: Awaited<ReturnType<typeof setup>>) =>
    (await wordsOf(s.repo)).map((w) => [w.key, ...w.cards.map((c) => c.suspended ?? false)]);

  it("a card on hold in Anki stays on hold, and one the setting held comes back", async () => {
    const s = await setup({
      reverse: true,
      anki: collection(
        { hond: 2 },
        { notes: [{ fields: ["kat", "cat", "", ""], answers: [3, 2], suspended: true }] },
      ),
    });
    await s.live.moveFromAnki();
    await s.live.reviewQueue();
    // Hond got its second card here.
    expect(await held(s)).toEqual([
      ["hond", false, false],
      ["kat", true, true],
    ]);
    s.reverse(false);
    await s.live.reviewQueue();
    expect(await held(s)).toEqual([
      ["hond", false, true],
      ["kat", true, true],
    ]);
    await s.repo.rebuild();
    s.reverse(true);
    await s.live.reviewQueue();
    expect(await held(s)).toEqual([
      ["hond", false, false],
      ["kat", true, true],
    ]);
  });
});

describe("what an import, a merge and a move store", () => {
  /** Everything stored, without the ids and times of the events themselves. */
  const stored = async (s: Awaited<ReturnType<typeof setup>>) =>
    createHash("sha256")
      .update(JSON.stringify([(await s.repo.exportEvents()).map((e) => e.event), s.profile()]))
      .digest("hex")
      .slice(0, 16);

  it("an import of a file with nothing new changes no card", async () => {
    const s = await setup({ starter: ["kat", "hond"] });
    const file = await deckFile(collection({ kat: 3, hond: 1, huis: 2 }));
    await importFile(s, file);
    const cards = async () => (await s.repo.nativeCollection("nl", [], { reviews: false })).cards;
    const before = await cards();
    const events = await types(s);
    await importFile(s, file);
    expect(await cards()).toEqual(before);
    expect(await types(s)).toEqual(events);
  });

  it("the saved file is named before-merge", async () => {
    const s = await setup({ starter: ["kat"] });
    await importFile(s, await deckFile(collection({ kat: 3 })));
    expect(s.backups).toEqual([expect.stringMatching(/^Vuurtoren-before-merge-/)]);
  });

  it("stores the same rows for the same files", async () => {
    // The rows hold study days, which begin at 4:00 in local time.
    vi.stubEnv("TZ", "Europe/Amsterdam");
    onTestFinished(() => void vi.unstubAllEnvs());
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      const s = await setup({ starter: ["kat", "hond"] });
      const file = await deckFile(collection({ kat: 3, hond: 1, huis: 2 }));
      await importFile(s, file);
      const first = await stored(s);
      await importFile(s, file);
      const again = await stored(s);
      await s.live.mergeWords();
      await s.live.exportPackage([]);
      const merged = await stored(s);
      const m = await setup({ anki: collection({ kat: 12, hond: 4 }), starter: ["kat", "huis"] });
      await m.live.moveFromAnki();
      expect([first, again, merged, await stored(m)]).toMatchInlineSnapshot(`
        [
          "759309f792b3e2f8",
          "759309f792b3e2f8",
          "759309f792b3e2f8",
          "13c3116df5f292b9",
        ]
      `);
    } finally {
      vi.useRealTimers();
    }
  });
});
