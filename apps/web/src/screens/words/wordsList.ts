/** The data of the list of words: what a row holds, the views and sources, and how rows are read. */
import {
  type InspectorEntry,
  type WordState,
  isMeaningKey,
  splitMeaningKey,
  studyDaysBetween,
} from "@app/core";
import type { WordInfo } from "@app/db";
import { readPracticeAgain } from "../../lastPractice.js";
import type { AppServices } from "../../services/types.js";
import { readLocalJSON } from "../../storage/local.js";

/** The views of the list: words to decide on, then by state. */
export type WordsView = "decide" | "due" | "new" | "learning" | "known" | "ignored" | "all";
export const VIEWS: { id: WordsView; label: string; native?: true }[] = [
  { id: "all", label: "All" },
  { id: "decide", label: "Met while reading" },
  { id: "due", label: "Due", native: true },
  { id: "new", label: "New" },
  { id: "learning", label: "Learning" },
  { id: "known", label: "Known" },
  { id: "ignored", label: "Ignored" },
];

/**
 * The view of `state` in the URL; without one, All (a fresh start has 500 words with cards and
 * nothing to decide yet, and the list must not look empty). "Met while reading" asks
 * for Met while reading.
 */
export function parseView(raw: string | undefined): WordsView {
  if (raw === "unknown" || raw === "seen") return "new";
  const v = VIEWS.find((x) => x.id === raw);
  return v ? v.id : "all";
}

/** Does a word belong in a view? "New" holds words met but not learned (new and seen). */
export function inView(
  view: WordsView,
  r: { state: WordState; hasCard?: boolean | undefined },
): boolean {
  if (view === "all" || view === "due") return true;
  const fresh = r.state === "unknown" || r.state === "seen";
  if (view === "decide") return fresh && !r.hasCard;
  if (view === "new") return fresh;
  return r.state === view;
}

/** What the address of Words says: the view, the filters, the search and the open word. */
export interface WordsSearch {
  state?: string;
  source?: string;
  level?: string;
  group?: string;
  q?: string;
  word?: string;
}

/** Optional table columns, off by default; the choice is remembered on this device. */
export interface WordColumns {
  recall: boolean;
  decks: boolean;
}
export const COLUMNS_KEY = "vuurtoren-words-columns";
export function readColumns(): WordColumns {
  const v = readLocalJSON(COLUMNS_KEY) as Partial<WordColumns> | undefined;
  return { recall: v?.recall === true, decks: v?.decks === true };
}

/** Where the listed words come from (the `source` search param). */
export type WordSource =
  | { kind: "text"; textId: string }
  | { kind: "unit"; courseId: string; unit: number }
  | { kind: "practice-again" };

/** Parse `source`: "text:<id>", "unit:<course>/<n>" or "practice-again"; null otherwise. */
export function parseSource(raw: string | undefined): WordSource | null {
  if (!raw) return null;
  if (raw === "practice-again") return { kind: "practice-again" };
  if (raw.startsWith("text:") && raw.length > 5) return { kind: "text", textId: raw.slice(5) };
  const unit = /^unit:(.+)\/(\d+)$/.exec(raw);
  if (unit) return { kind: "unit", courseId: unit[1]!, unit: Number(unit[2]) };
  return null;
}

/** One row of the table, whatever the source. */
export interface WordRow {
  key: string;
  lemma: string;
  article?: string | undefined;
  state: WordState;
  appLearning?: boolean | undefined;
  pKnown: number | null;
  gloss?: string | undefined;
  decks: string[];
  /** The word has a card (in Anki, or Vuurtoren's own). */
  hasCard?: boolean | undefined;
  /** Inspector entry when the source has one (a text: with its sentence from that text). */
  entry?: InspectorEntry;
  /** Native mode, Due view: when the word's card came due. */
  due?: number;
  /** One meaning of a word (`bank~bench`); listed under its word. */
  meaning?: boolean;
  /** The word as a whole, with its meanings listed under it. */
  hasMeanings?: boolean;
  /** A meaning met while reading: the sentence it was met in, and where the word stands. */
  sentence?: string;
  sentenceHighlight?: [number, number];
  /** The sentence on the word's card or in the course book, and the place marked there: `sentenceOf` reads it. */
  cardSentence?: string;
  cardHighlight?: [number, number];
  /** Known by its rung while its card still comes back. */
  comesBack?: boolean;
}

/**
 * The meanings of a word sit together, right under the word when it is listed too ("de bank", then
 * "bench" and "bank (money)" under it). Order is kept otherwise.
 */
export function groupMeanings(rows: WordRow[]): WordRow[] {
  const byWord = new Map<string, WordRow[]>();
  for (const r of rows) {
    const { lemma, sense } = splitMeaningKey(r.key);
    if (!sense) continue;
    const list = byWord.get(lemma);
    if (list) list.push({ ...r, meaning: true });
    else byWord.set(lemma, [{ ...r, meaning: true }]);
  }
  if (!byWord.size) return rows;
  // A Set, not a search per row: this runs over every word in the level view.
  const keys = new Set(rows.map((x) => x.key));
  const out: WordRow[] = [];
  const placed = new Set<string>();
  for (const r of rows) {
    const { lemma, sense } = splitMeaningKey(r.key);
    if (sense) {
      // Its word comes later or not at all: the meanings go where the first of them was.
      if (placed.has(lemma) || keys.has(lemma)) continue;
      placed.add(lemma);
      out.push(...byWord.get(lemma)!);
      continue;
    }
    if (byWord.has(r.key) && !placed.has(r.key)) {
      placed.add(r.key);
      out.push({ ...r, hasMeanings: true }, ...byWord.get(r.key)!);
    } else out.push(r);
  }
  return out;
}

/**
 * The best matches first: the word itself, then words that begin with what was typed, then the
 * rest. Each keeps the order it had.
 */
export function bestFirst(rows: readonly WordRow[], query: string): WordRow[] {
  const q = query.toLowerCase();
  const tiers: WordRow[][] = [[], [], []];
  for (const r of rows) {
    const word = r.lemma.toLowerCase();
    tiers[word === q ? 0 : word.startsWith(q) ? 1 : 2]!.push(r);
  }
  return tiers.flat();
}

/** The rows that have the search in the word or its meaning, best first. */
export function searchRows(rows: readonly WordRow[], query: string): WordRow[] {
  const q = query.toLowerCase();
  const found = rows
    .filter((r) => r.key.toLowerCase().includes(q) || (r.gloss ?? "").toLowerCase().includes(q))
    // The meanings are put under their words again: one of the two may not be found.
    .map((r) => {
      const plain = { ...r };
      delete plain.meaning;
      delete plain.hasMeanings;
      return plain;
    });
  return groupMeanings(bestFirst(found, q));
}

const DAY_MS = 86_400_000;
/** "today", "tomorrow", "in 3 days" for a next review (overdue counts as today). */
export function nextIn(due: number, now = Date.now()): string {
  const days = studyDaysBetween(now, due);
  if (days <= 0) return "today";
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

/** "due today", "due yesterday", "due 3 days ago". */
export function dueAgo(due: number, now = Date.now()): string {
  const days = Math.floor((now - due) / DAY_MS);
  if (days <= 0) return "due today";
  return days === 1 ? "due yesterday" : `due ${days} days ago`;
}

// A meaning key (`bank~bench`) shows as its word; its English is the meaning.
const rowOf = (w: WordInfo): WordRow => ({
  key: w.key,
  lemma: splitMeaningKey(w.key).lemma,
  article: w.article,
  state: w.state,
  appLearning: w.appLearning,
  pKnown: w.pKnown,
  gloss: w.gloss,
  decks: w.decks,
  hasCard: w.noteIds.length > 0,
  ...(w.sentence ? { cardSentence: w.sentence } : {}),
  ...(w.sentence && w.sentenceHighlight ? { cardHighlight: w.sentenceHighlight } : {}),
});

/** A row of "Met while reading": a meaning there carries the sentence it was met in. */
const metRowOf = (w: WordInfo): WordRow => ({
  ...rowOf(w),
  ...(w.sentence && isMeaningKey(w.key)
    ? {
        sentence: w.sentence,
        ...(w.sentenceHighlight ? { sentenceHighlight: w.sentenceHighlight } : {}),
      }
    : {}),
});

/** Rows for a source and filters. Text and unit lists are filtered here; the rest by the service. */
export async function loadRows(
  services: AppServices,
  source: WordSource | null,
  filters: { view: WordsView; query?: string | undefined; limit: number },
): Promise<WordRow[]> {
  const rows = await loadRowsAsListed(services, source, filters);
  return filters.query ? searchRows(rows, filters.query) : groupMeanings(rows);
}

async function loadRowsAsListed(
  services: AppServices,
  source: WordSource | null,
  filters: { view: WordsView; limit: number },
): Promise<WordRow[]> {
  const { view, limit } = filters;
  // Due view: the words due now, narrowed to the chosen source.
  const dueAt =
    view === "due"
      ? new Map((await services.dueWords({ limit: 1000 })).map((w) => [w.key, w.due]))
      : null;
  const withDue = (r: WordRow): WordRow =>
    dueAt?.has(r.key) ? { ...r, due: dueAt.get(r.key)! } : r;
  const keep = (r: WordRow) => (dueAt ? dueAt.has(r.key) : inView(view, r));
  if (view === "due" && !source) {
    return (await services.dueWords({ limit })).map((w) => ({ ...rowOf(w), due: w.due }));
  }
  if (source?.kind === "text") {
    const items = await services.textWords(source.textId);
    return items
      .map((w): WordRow => ({
        key: w.key,
        lemma: w.lemma,
        article: w.pos === "NOUN" ? w.article : undefined,
        state: w.entry.state,
        appLearning: w.entry.appLearning,
        pKnown: w.entry.pKnown,
        gloss: w.glosses[0],
        decks: w.entry.decks,
        hasCard: w.entry.anki.noteIds.length > 0,
        entry: w.entry,
      }))
      .filter(keep)
      .map(withDue);
  }
  if (source?.kind === "unit") {
    const u = await services.unit(source.courseId, source.unit);
    return (u?.words ?? [])
      .map((w): WordRow => ({
        key: w.key,
        lemma: w.lemma,
        article: w.article ?? undefined,
        state: w.state === "absent" ? "unknown" : w.state,
        pKnown: null,
        gloss: w.gloss ?? undefined,
        decks: w.decks,
        hasCard: w.state !== "absent",
        ...(w.example ? { cardSentence: w.example } : {}),
      }))
      .filter(keep)
      .map(withDue);
  }
  const keys = source?.kind === "practice-again" ? readPracticeAgain() : undefined;
  if (keys && keys.length === 0) return [];
  if (dueAt && keys) {
    return (await services.words({ keys }))
      .map(rowOf)
      .filter(keep)
      .map(withDue)
      .sort((a, b) => (a.due ?? 0) - (b.due ?? 0));
  }
  if (view === "decide" && !keys) {
    return (await services.wordsToDecide({ limit })).map(metRowOf);
  }
  const base = { limit, ...(keys ? { keys } : {}) };
  if (view === "new") {
    const [fresh, seen] = await Promise.all([
      services.words({ ...base, state: "unknown" }),
      services.words({ ...base, state: "seen" }),
    ]);
    return [...seen, ...fresh].map(rowOf);
  }
  if (view === "decide") return (await services.words(base)).map(rowOf).filter(keep);
  const state = view === "all" || view === "due" ? undefined : view;
  return (await services.words({ ...base, ...(state ? { state } : {}) })).map(rowOf);
}
