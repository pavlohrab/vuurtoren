/** Forms without a language server, over a database with the dictionary pack's tables. */
import { DatabaseSync } from "node:sqlite";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { afterEach, describe, expect, it, vi } from "vitest";
import { entryLookup, glossLookup, type Query } from "../dictionary/lookup.js";

const pack = vi.hoisted(() => ({ on: null as unknown }));
vi.mock("../dictionary/device.js", async (load) => ({
  ...(await load<object>()),
  deviceDictionary: () => pack.on,
}));
const { createLiveServices } = await import("./live.js");
const { cards } = await import("./todayTestKit.js");

/** Word, part of speech, senses: as the published pack has them. */
const ENTRIES: [string, string, ...string[]][] = [
  ["gracht", "noun", "canal"],
  ["grachten", "noun", "plural of gracht"],
  ["lopen", "verb", "to walk"],
  ["loopt", "verb", "inflection of lopen: second/third-person singular present indicative"],
  ["loop", "noun", "course, duration"],
  ["loop", "verb", "inflection of lopen: first-person singular present indicative"],
  ["inlopen", "verb", "to walk into"],
  ["mooi", "adj", "beautiful"],
  ["mooie", "adj", "inflection of mooi: plural attributive"],
  ["bellen", "verb", "to call"],
  ["bellen", "noun", "plural of bel"],
  ["belde", "verb", "inflection of bellen: singular past indicative"],
  ["opbellen", "verb", "to call up"],
  ["opgebeld", "verb", "past participle of opbellen"],
  ["zijn", "verb", "to be"],
  ["wassen", "verb", "to wash"],
  ["was", "verb", "singular past indicative of zijn"],
  ["was", "noun", "laundry"],
  ["was", "verb", "inflection of wassen: first-person singular present indicative"],
  ["kus", "noun", "kiss"],
  ["kussen", "verb", "to kiss"],
  ["kussen", "noun", "pillow, cushion"],
  ["kussen", "noun", "plural of kus"],
  ["boek", "noun", "book"],
  ["boeken", "verb", "to book, to reserve"],
  ["boeken", "noun", "plural of boek"],
  ["government", "noun", "made up"],
  ["democratie", "noun", "a form of government"],
  ["mooist", "adj", "superlative degree of mooi"],
  ["mooiste", "adj", "inflection of mooist: plural attributive"],
  ["ruim", "adj", "spacious"],
  ["ruimen", "verb", "to clear"],
  ["ruime", "verb", "singular present subjunctive of ruimen"],
  ["koel", "adj", "cool"],
  ["koeler", "noun", "cooler"],
  ["maar", "adv", "only, just"],
  ["maar", "conj", "but"],
  ["maar", "verb", "inflection of maren: first-person singular present indicative"],
  ["maren", "verb", "to announce, to make known"],
  ["niet", "adv", "not"],
  ["niet", "noun", "staple (wire fastener)"],
  ["niet", "verb", "inflection of nieten: first/second/third-person singular present indicative"],
  ["nieten", "verb", "to staple"],
  ["verliefd", "adj", "in love"],
  ["verliefd", "verb", "past participle of verlieven"],
  ["verlieven", "verb", "to fall in love"],
  ["verliefde", "verb", "inflection of verlieven: singular past indicative"],
  ["een", "article", "a, an"],
  ["een", "num", "one"],
  ["een", "noun", "one (digit or figure 1)"],
  ["één", "num", "alternative form of een (“one”)"],
  ["één", "noun", "alternative form of een (“one”)"],
  ["deze", "det", "this"],
  ["deze", "pron", "this (one)"],
  ["dit", "det", "neuter singular of deze (“this”)"],
  ["dit", "pron", "neuter singular of deze; this, this here"],
  ["in", "prep", "in"],
  ["in", "adv", "in, inside"],
  ["erin", "adv", "pronominal adverb form of in + het"],
  ["daarin", "adv", "pronominal adverb form of in + dat"],
  ["Zweden", "name", "Sweden"],
  ["Zweden", "noun", "plural of Zweed"],
  ["Zweed", "noun", "Swede"],
  ["wonen", "verb", "to live (in a certain place)"],
  ["woont", "verb", "inflection of wonen: second/third-person singular present indicative"],
  ["belt", "noun", "a heap, hill"],
  ["belt", "verb", "inflection of bellen: second/third-person singular present indicative"],
];
/** Forms with no entry of their own. */
const FORMS: [string, string][] = [
  ["mooiere", "mooi"],
  ["koelers", "koel"],
  ["koelers", "koeler"],
];

function dictionary() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE entries (id INTEGER PRIMARY KEY, word TEXT, pos TEXT, article TEXT, glosses TEXT, ipa TEXT);" +
      "CREATE TABLE forms (form TEXT, lemma TEXT, pos TEXT);" +
      "CREATE TABLE wordforms (lemma TEXT, pos TEXT, data TEXT);",
  );
  for (const [word, pos, ...senses] of ENTRIES)
    db.prepare("INSERT INTO entries (word, pos, glosses) VALUES (?,?,?)").run(
      word,
      pos,
      JSON.stringify(senses),
    );
  for (const [form, lemma] of FORMS)
    db.prepare("INSERT INTO forms VALUES (?,?,'adj')").run(form, lemma);
  const q: Query = (sql, params) => db.prepare(sql).all(...params) as Record<string, unknown>[];
  return {
    gloss: async (words: string[]) => glossLookup(q, words),
    entry: async (word: string, pos?: string) => entryLookup(q, word, pos),
  };
}

/** The app with cards for `words`, without a server. */
async function app(words: string[], { dict = true } = {}) {
  pack.on = dict ? dictionary() : null;
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  const now = Date.now();
  if (words.length)
    await repo.append(
      cards(
        words.map((key, i) => ({
          key,
          id: 7000 + i,
          due: now + 4 * 86_400_000,
          lastReview: now - 86_400_000,
          stability: 5,
        })),
      ),
    );
  return { repo, live: createLiveServices(repo) };
}
afterEach(() => vi.unstubAllGlobals());

describe("a form without the language server", () => {
  it.each([
    ["grachten", "De grachten zijn mooi.", "gracht"],
    ["loopt", "Hij loopt in het park.", "lopen"],
    ["mooie", "Een mooie stad.", "mooi"],
    ["mooiere", "Een mooiere stad.", "mooi"],
    ["mooiste", "De mooiste stad.", "mooi"],
    ["opgebeld", "Zij heeft hem opgebeld.", "opbellen"],
    ["belde", "Hij belde zijn moeder op.", "opbellen"],
    ["belde", "Hij belde op maandag.", "bellen"],
    ["boeken", "De boeken zijn oud.", "boek"],
    ["loop", "Ik loop naar huis.", "lopen"],
    ["loop", "Nu loop ik naar huis.", "lopen"],
    ["woont", "Hij woont hier.", "wonen"],
    ["belt", "Hij belt zijn moeder op.", "opbellen"],
    ["verliefde", "Een verliefde man.", "verliefd"],
  ])("%s in “%s” is the card of %s", async (form, sentence, word) => {
    const { live } = await app([word]);
    const entry = await live.inspectForm(form, sentence);
    expect(entry).toMatchObject({ key: word, lemma: word, surface: form, sentence });
    expect(entry.anki.noteIds).toHaveLength(1);
  });

  it("has the word's meaning, also when nobody has the word", async () => {
    const { live } = await app([]);
    const entry = await live.inspectForm("grachten", "De grachten zijn mooi.");
    expect(entry).toMatchObject({ key: "gracht", glosses: ["canal"] });
  });

  it("without a sentence it is found too", async () => {
    const { live } = await app(["gracht"]);
    expect((await live.inspectForm("grachten")).key).toBe("gracht");
  });

  it.each([
    ["kussen", "Mijn kussen is zacht.", "kus"],
    ["kussen", "Het kussen is zacht.", "kus"],
    ["was", "Ik was ziek.", "wassen"],
    ["was", "De was is droog.", "zijn"],
    ["belde", "Waar belde hij op?", "bellen"],
    ["ruime", "Een ruime kamer.", "ruimen"],
    ["koelers", "Twee koelers.", "koel"],
    ["democratie", "Een democratie.", "government"],
    // A small word beside a pronoun is no verb.
    ["maar", "Maar ik heb geen tijd.", "maren"],
    ["niet", "Dat weet ik niet.", "nieten"],
    // The pronoun before it does not open the clause.
    ["verliefd", "Ben jij verliefd?", "verlieven"],
    // A participle is not what follows a subject.
    ["verliefd", "Als jij verliefd bent.", "verlieven"],
    // Senses that name another word and are not a form of it.
    ["één", "Ik heb er één.", "een"],
    ["dit", "Dit is mooi.", "deze"],
    ["erin", "Wat zit erin?", "in"],
    ["daarin", "Daarin zit een kat.", "in"],
    // A capital inside the sentence: the name.
    ["zweden", "Ze komt uit Zweden.", "zweed"],
  ])("%s in “%s” does not become %s", async (form, sentence, wrong) => {
    const { live } = await app([wrong]);
    expect((await live.inspectForm(form, sentence)).key).toBe(form);
  });

  it("a form that is a word of its own in the words stays that word", async () => {
    const { live } = await app(["gracht", "grachten"]);
    const entry = await live.inspectForm("grachten", "De grachten zijn mooi.");
    expect(entry.key).toBe("grachten");
    expect(entry.anki.noteIds).toEqual([7001000]);
  });

  it("without a dictionary nothing is guessed", async () => {
    const { live } = await app(["gracht"], { dict: false });
    expect((await live.inspectForm("grachten", "De grachten.")).key).toBe("grachten");
  });

  it.each([true, false])(
    "the exercise that asks for a word names it (dictionary: %s)",
    async (dict) => {
      const { live } = await app(["zijn"], { dict });
      const entry = await live.inspectForm("was", "Ik was ziek.", "zijn");
      expect(entry).toMatchObject({ key: "zijn", surface: "was" });
      expect(entry.anki.noteIds).toHaveLength(1);
    },
  );

  it("Learn, I know it and Undo act on the word, and no second card is made", async () => {
    const { repo, live } = await app(["gracht"]);
    const look = () => live.inspectForm("grachten", "De grachten zijn mooi.");
    const before = await look();
    const { undo } = await live.markKnown(await look());
    expect((await look()).state).toBe("known");
    await live.undoKnown!(undo!);
    const { state, anki } = await look();
    expect({ state, anki }).toEqual({ state: before.state, anki: before.anki });
    // A new word: the card is the word's, under every form.
    const { noteId } = await live.addToAnki(await live.inspectForm("mooie", "Een mooie stad."));
    expect((await live.inspectForm("mooiere", "Een mooiere stad.")).anki.noteIds).toEqual([noteId]);
    await live.removeWord!(noteId);
    expect((await repo.words("nl")).map((w) => w.key)).toEqual(["gracht"]);
  });

  it("a server that answers has the last word", async () => {
    const { live } = await app(["gracht"]);
    const token = { i: 0, text: "grachten", lemma: "grachten", is_word: true, particle_of: null };
    vi.stubGlobal("fetch", async (url: string | URL | Request) =>
      String(url instanceof Request ? url.url : url).includes("analyze")
        ? new Response(JSON.stringify([{ tokens: [token], sentences: [] }]))
        : Promise.reject(new Error("offline")),
    );
    expect((await live.inspectForm("grachten", "Grachten.")).key).toBe("grachten");
    expect((await live.inspectForm("grachten")).key).toBe("grachten");
    expect((await live.inspectForm("grachten", "Grachten.", "gracht")).key).toBe("grachten");
  });
});
