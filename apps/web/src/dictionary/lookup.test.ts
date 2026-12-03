// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { entryLookup, glossLookup, isFormOf, untarFile, type Query } from "./lookup.js";

/** The same small dictionaries as dictionary.rs's tests, so both read them alike. */
function db(sql: string): { q: Query; db: DatabaseSync } {
  const d = new DatabaseSync(":memory:");
  d.exec(sql);
  return {
    db: d,
    q: (s, params) => d.prepare(s).all(...params) as Record<string, unknown>[],
  };
}

const SCHEMA = `CREATE TABLE entries (id INTEGER PRIMARY KEY, word TEXT NOT NULL, pos TEXT NOT NULL,
  article TEXT, gender TEXT, glosses TEXT NOT NULL, forms TEXT NOT NULL, ipa TEXT);
  CREATE TABLE forms (form TEXT NOT NULL, lemma TEXT NOT NULL, pos TEXT NOT NULL);`;

describe("the dictionary pack in the browser", () => {
  it("finds a word's own entries, then those of the lemma of a form", () => {
    const { q } = db(`${SCHEMA}
      INSERT INTO entries(word, pos, article, glosses, forms)
        VALUES ('fiets', 'noun', 'de', '["bicycle"]', '["fietsen"]'),
               ('fietsen', 'verb', NULL, '["to cycle"]', '[]'),
               ('huis', 'noun', 'het', '["house", "home"]', '["huizen"]');
      INSERT INTO forms VALUES ('huizen', 'huis', 'noun');`);
    const found = glossLookup(q, ["Huis", "huizen", "fietsen", "onbekend"]);
    expect(found["Huis"]).toEqual([{ pos: "noun", article: "het", glosses: ["house", "home"] }]);
    expect(found["huizen"]).toEqual(found["Huis"]);
    expect(found["fietsen"]![0]!.pos).toBe("verb");
    expect(found["onbekend"]).toEqual([]);
  });

  it("gives the word card's entry: the lemma, its forms, family and base", () => {
    const { q, db: d } = db(`${SCHEMA}
      CREATE TABLE wordforms (lemma TEXT NOT NULL, pos TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE extras (entry_id INTEGER PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE family (stem TEXT NOT NULL, word TEXT NOT NULL);
      INSERT INTO entries(id, word, pos, glosses, forms) VALUES
        (1, 'doen', 'verb', '["to do"]', '["doet"]'),
        (2, 'opendoen', 'verb', '["to open"]', '["doet open"]'),
        (3, 'doet', 'verb', '["inflection of doen: third-person singular"]', '[]');
      INSERT INTO forms VALUES ('doet', 'doen', 'verb');
      INSERT INTO wordforms VALUES ('opendoen', 'verb',
        '{"participle": "opengedaan", "separable": {"particle": "open", "stem": "doen"}}');
      INSERT INTO extras VALUES (2, '{"senses": [{"gloss": "to open", "synonyms": ["openen"]}]}');
      INSERT INTO family VALUES ('doen', 'opendoen'), ('doen', 'dichtdoen');`);
    const doet = entryLookup(q, "doet") as unknown as {
      word: string;
      entries: Record<string, unknown>[];
    };
    expect(doet.word).toBe("doen");
    expect(doet.entries[0]!["family"]).toEqual(["dichtdoen", "opendoen"]);
    const open = entryLookup(q, "opendoen", "verb") as unknown as {
      entries: { base: string; forms: { participle: string }; extras: unknown }[];
    };
    expect(open.entries[0]!.base).toBe("doen");
    expect(open.entries[0]!.forms.participle).toBe("opengedaan");
    expect(open.entries[0]!.extras).toEqual({
      senses: [{ gloss: "to open", synonyms: ["openen"] }],
    });
    expect(entryLookup(q, "wegmoeten").entries).toEqual([]);
    expect(isFormOf("inflection of doen: plural")).toBe(true);
    expect(isFormOf("to open")).toBe(false);

    // Packs from 2026.11.4 rank the family: common words first.
    d.exec(`ALTER TABLE family ADD COLUMN rank INTEGER NOT NULL DEFAULT 0;
      UPDATE family SET rank = 450 WHERE word = 'opendoen';
      UPDATE family SET rank = 300 WHERE word = 'dichtdoen';`);
    const ranked = entryLookup(q, "doen") as unknown as { entries: { family: string[] }[] };
    expect(ranked.entries[0]!.family).toEqual(["opendoen", "dichtdoen"]);
  });

  it("takes the SQLite file out of the pack's tar", () => {
    const header = (name: string, size: number) => {
      const h = new Uint8Array(512);
      const put = (s: string, at: number) => h.set(new TextEncoder().encode(s), at);
      put(name, 0);
      put(size.toString(8).padStart(11, "0"), 124);
      put("0", 156);
      put("ustar", 257);
      return h;
    };
    const pad = (n: number) => new Uint8Array(Math.ceil(n / 512) * 512 - n);
    const notes = new TextEncoder().encode("hello");
    const file = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    const tar = new Uint8Array([
      ...header("README", notes.length),
      ...notes,
      ...pad(notes.length),
      ...header("dictionary-nl.sqlite", file.length),
      ...file,
      ...pad(file.length),
      ...new Uint8Array(1024),
    ]);
    expect([...untarFile(tar, ".sqlite")!]).toEqual([...file]);
    expect(untarFile(tar, ".db")).toBeNull();
  });
});
