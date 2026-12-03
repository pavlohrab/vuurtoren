/**
 * The `dictionary-nl` pack read in the browser (app.vuurtoren.app, an iPhone): the same SQLite
 * file and the same two lookups as the phone app (`apps/desktop/src-tauri/src/dictionary.rs`),
 * so a word gets the same meaning and the same word card everywhere. The answers have the
 * shapes of the language server's `POST /gloss` and `POST /entry`.
 *
 * Kept apart from the worker that holds the file, so it runs on any SQLite (tests use
 * node:sqlite).
 */
import type { EntryResult } from "@app/nlp-client";

/** One query: rows as plain objects. */
export type Query = (sql: string, params: (string | number)[]) => Record<string, unknown>[];

/** One entry, as `/gloss` gives it. */
export interface GlossEntry {
  pos: string;
  article: string | null;
  glosses: string[];
}

/** As many words as `dictionary.rs` takes in one call. */
const MAX_WORDS = 2000;

const parse = (s: unknown): string[] => {
  try {
    const v: unknown = JSON.parse(String(s));
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

const glossRows = (q: Query, sql: string, key: string): GlossEntry[] =>
  q(sql, [key]).map((r) => ({
    pos: String(r["pos"]),
    article: r["article"] == null ? null : String(r["article"]),
    glosses: parse(r["glosses"]),
  }));

/** Entries per word (case-insensitive): its own, else those of the lemma it is a form of. */
export function glossLookup(q: Query, words: string[]): Record<string, GlossEntry[]> {
  const out: Record<string, GlossEntry[]> = {};
  for (const word of words.slice(0, MAX_WORDS)) {
    if (word in out) continue;
    const key = word.trim().toLowerCase();
    let entries = glossRows(
      q,
      "SELECT pos, article, glosses FROM entries WHERE lower(word) = ?1 ORDER BY id",
      key,
    );
    if (!entries.length)
      entries = glossRows(
        q,
        "SELECT e.pos, e.article, e.glosses FROM entries e WHERE lower(e.word) IN " +
          "(SELECT lower(lemma) FROM forms WHERE lower(form) = ?1) ORDER BY e.id",
        key,
      );
    out[word] = entries;
  }
  return out;
}

/** Words before "of" that make a gloss only a pointer to another word ("plural of huis"). */
const FORM_OF = new Set([
  "inflection",
  "plural",
  "diminutive",
  "participle",
  "form",
  "spelling",
  "comparative",
  "superlative",
  "singular",
  "genitive",
  "dative",
  "tense",
  "indicative",
  "subjunctive",
  "imperative",
  "infinitive",
  "variant",
  "abbreviation",
  "contraction",
  "misspelling",
  "clipping",
  "alternative",
  "forms",
]);

export function isFormOf(gloss: string): boolean {
  const words = gloss
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7)
    .map((w) => w.toLowerCase());
  return words.some((w, i) => w === "of" && i > 0 && FORM_OF.has(words[i - 1]!));
}

const hasTable = (q: Query, name: string): boolean =>
  q("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [name]).length > 0;

const json = (s: unknown): unknown => {
  if (s == null) return undefined;
  try {
    return JSON.parse(String(s));
  } catch {
    return undefined;
  }
};

interface Row {
  id: number;
  word: string;
  pos: string;
  article: string | null;
  glosses: string[];
  ipa: string | null;
}

const COLS = "SELECT id, word, pos, article, glosses, ipa FROM entries";

const entryRows = (q: Query, sql: string, key: string): Row[] =>
  q(sql, [key]).map((r) => ({
    id: Number(r["id"]),
    word: String(r["word"]),
    pos: String(r["pos"]),
    article: r["article"] == null ? null : String(r["article"]),
    glosses: parse(r["glosses"]),
    ipa: r["ipa"] == null ? null : String(r["ipa"]),
  }));

/** Everything the word card shows about `word`, as `/entry` gives it (`dictionary.rs` entry). */
export function entryLookup(q: Query, word: string, pos?: string): EntryResult {
  const key = word.trim().toLowerCase();
  let rows = entryRows(q, `${COLS} WHERE lower(word) = ?1 ORDER BY id`, key);
  if (!rows.some((r) => r.glosses.some((g) => !isFormOf(g)))) {
    const lemma = entryRows(
      q,
      `${COLS} WHERE lower(word) IN (SELECT lower(lemma) FROM forms WHERE lower(form) = ?1) ` +
        "AND lower(word) != ?1 ORDER BY id",
      key,
    );
    if (lemma.length) rows = lemma;
  }
  if (pos && rows.some((r) => r.pos === pos)) rows = rows.filter((r) => r.pos === pos);
  const extras = hasTable(q, "extras");
  const family = hasTable(q, "family");
  const entries = rows.map((r) => {
    const e: Record<string, unknown> = { pos: r.pos, article: r.article, glosses: r.glosses };
    if (r.ipa != null) e["ipa"] = r.ipa;
    const lower = r.word.toLowerCase();
    const forms = json(
      q("SELECT data FROM wordforms WHERE lower(lemma) = ?1 AND pos = ?2 LIMIT 1", [
        lower,
        r.pos,
      ])[0]?.["data"],
    ) as { separable?: { stem?: unknown } } | undefined;
    if (extras) {
      const x = json(q("SELECT data FROM extras WHERE entry_id = ?1", [r.id])[0]?.["data"]);
      if (x !== undefined) e["extras"] = x;
    }
    if (family && r.pos === "verb") {
      // Common words first (rank); packs before 2026.11.4 have no rank column: by name.
      let fam: Record<string, unknown>[];
      try {
        fam = q(
          "SELECT word FROM family WHERE lower(stem) = ?1 GROUP BY word ORDER BY MAX(rank) DESC, word",
          [lower],
        );
      } catch {
        fam = q("SELECT DISTINCT word FROM family WHERE lower(stem) = ?1 ORDER BY word", [lower]);
      }
      const words = fam.map((f) => String(f["word"])).filter((w) => w.toLowerCase() !== lower);
      if (words.length) e["family"] = words;
      const stem = forms?.separable?.stem;
      if (stem !== undefined) e["base"] = stem;
    }
    if (forms !== undefined) e["forms"] = forms;
    return e;
  });
  return { word: rows[0]?.word ?? word.trim(), entries } as unknown as EntryResult;
}

/**
 * The first file in a tar archive whose name ends with `suffix` (the pack holds one SQLite
 * file). Plain ustar, as `tar` and Python's tarfile write it.
 */
export function untarFile(tar: Uint8Array, suffix: string): Uint8Array | null {
  const text = new TextDecoder();
  let at = 0;
  while (at + 512 <= tar.length) {
    const head = tar.subarray(at, at + 512);
    if (head.every((b) => b === 0)) return null;
    const field = (from: number, len: number) =>
      text.decode(head.subarray(from, from + len)).replace(/\0.*$/s, "");
    const prefix = field(345, 155);
    const name = (prefix ? `${prefix}/` : "") + field(0, 100);
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1);
    const body = at + 512;
    if ((type === "0" || type === "") && name.endsWith(suffix))
      return tar.subarray(body, body + size);
    at = body + Math.ceil(size / 512) * 512;
  }
  return null;
}
