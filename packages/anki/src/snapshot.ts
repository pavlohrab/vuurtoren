/**
 * Build the learner-model snapshot from Anki: detect every target-language deck, read notes,
 * cards, review log and (if FSRS is on) memory state, map headwords to keys with the NLP
 * analyzer, and merge per key. Read-only. Shared by the web app and tools/anki-report.
 */
import { type WordKnowledge, type WordState, classifyCard, mergeKnowledge } from "@app/core";
import { cleanField, firstAlternative, firstSentence, sentenceUnits } from "./clean.js";
import {
  type AnkiConnectClient,
  type CardInfo,
  type NoteInfo,
  ankiEscape,
  exactDeckQuery,
} from "./client.js";
import {
  type Candidate,
  type DetectFn,
  type NoteSample,
  rankCandidates,
  selectCandidates,
} from "./detect.js";
import { type CardExtras, noteMemory, presetDecay } from "./memory.js";

/** Subset of server/nlp TermAnalysis needed here. */
export interface TermKey {
  key: string;
  aliases: string[];
  article: string | null;
}

export interface SnapshotDeps {
  anki: AnkiConnectClient;
  lang: string;
  detect: DetectFn;
  analyzeTerms: (terms: string[]) => Promise<TermKey[]>;
  /** Minimum target-language share of a word field (default 0.5). */
  minShare?: number;
  /** Notes sampled per deck for detection (default 30). */
  samplePerDeck?: number;
  /** Restrict to these deck names. */
  decks?: string[];
  /** Decks read even when they are small (e.g. the app's own target deck). */
  alwaysInclude?: string[];
  random?: () => number;
  onProgress?: (message: string) => void;
  now?: number;
}

/** Structurally compatible with @app/db AnkiWordEntry. */
export interface SnapshotEntry {
  key: string;
  state: WordState;
  pKnown: number;
  noteIds: number[];
  decks: string[];
  gloss?: string;
  article?: string;
  /** Example sentence from the note's sentence field (first sentence/line). */
  sentence?: string;
  /** English translation of that sentence, when the note type has one. */
  sentenceTranslation?: string;
  /** The newest review of any of its cards (ms), for "not on the same day" in Practice. */
  lastReviewMs?: number;
}

/** Per-note detail, useful for reports and checks. */
export interface SnapshotNote {
  source: Candidate;
  note: NoteInfo;
  raw: string;
  cleaned: string;
  term: TermKey;
  studied: boolean;
  knowledge: WordKnowledge;
  /** The newest review of the note's cards (ms), when it was reviewed. */
  lastReviewMs?: number;
}

export interface Snapshot {
  lang: string;
  candidates: Candidate[];
  sources: Candidate[];
  entries: SnapshotEntry[];
  notes: SnapshotNote[];
  cards: number;
  reviewedCards: number;
  fsrsCards: number;
}

const MIN_DECK_NOTES = 10;

/** Detection found no target-language vocabulary deck. */
class NoSourceDecksError extends Error {
  override readonly name = "NoSourceDecksError";
  constructor(readonly lang: string) {
    super(`No ${lang} vocabulary decks found in Anki.`);
  }
}

function sampleOf<T>(xs: T[], n: number, random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, n);
}

const fieldValues = (n: NoteInfo) =>
  Object.fromEntries(Object.entries(n.fields).map(([k, v]) => [k, v.value]));

/** Detect which deck/note-type pairs hold target-language vocabulary. */
export async function detectSources(
  deps: SnapshotDeps,
): Promise<{ candidates: Candidate[]; selected: Candidate[] }> {
  const random = deps.random ?? Math.random;
  const samples: NoteSample[] = [];
  const deckNames = (await deps.anki.deckNames()).filter(
    (d) => !deps.decks || deps.decks.includes(d),
  );
  for (const d of deckNames) {
    const ids = await deps.anki.findNotes(exactDeckQuery(d));
    const forced = deps.alwaysInclude?.includes(d) ?? false;
    if (ids.length === 0 || (ids.length < MIN_DECK_NOTES && !deps.decks && !forced)) continue;
    for (const n of await deps.anki.notesInfo(sampleOf(ids, deps.samplePerDeck ?? 30, random))) {
      samples.push({
        deck: d,
        deckNoteCount: ids.length,
        modelName: n.modelName,
        fields: fieldValues(n),
      });
    }
  }
  deps.onProgress?.(`Sampled ${samples.length} notes from ${deckNames.length} decks`);
  const candidates = await rankCandidates(samples, deps.detect, deps.lang);
  return { candidates, selected: selectCandidates(candidates, deps.minShare ?? 0.5) };
}

/** FSRS-6 decay per deck of the cards that have FSRS memory; decks without one are left out. */
async function presetDecays(
  anki: SnapshotDeps["anki"],
  cards: CardInfo[],
  fsrs: Map<number, unknown>,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const decks = new Set(cards.filter((c) => fsrs.get(c.cardId)).map((c) => c.deckName));
  for (const deck of decks) {
    const decay = presetDecay(await anki.deckConfig(deck));
    if (decay !== undefined) out.set(deck, decay);
  }
  return out;
}

/** Build the full snapshot (optionally for already-chosen sources). */
export async function buildSnapshot(deps: SnapshotDeps, chosen?: Candidate[]): Promise<Snapshot> {
  const now = deps.now ?? Date.now();
  const { candidates, selected } = chosen
    ? { candidates: chosen, selected: chosen }
    : await detectSources(deps);
  // With chosen sources (the language profile) an empty list is fine: a "start fresh" user has
  // no decks yet. Only blind detection that finds nothing is an error.
  if (!selected.length && !chosen) throw new NoSourceDecksError(deps.lang);
  deps.onProgress?.(
    `Reading ${selected.length} deck(s): ${selected.map((s) => s.deck).join(", ")}`,
  );

  const loaded: { source: Candidate; notes: NoteInfo[]; cards: CardInfo[] }[] = [];
  for (const source of selected) {
    const ids = await deps.anki.findNotes(
      `${exactDeckQuery(source.deck)} "note:${ankiEscape(source.modelName)}"`,
    );
    const notes = await deps.anki.notesInfo(ids);
    const cards = await deps.anki.cardsInfo(notes.flatMap((n) => n.cards));
    loaded.push({ source, notes, cards });
  }
  const allCards = loaded.flatMap((l) => l.cards);
  const reviewed = allCards.filter((c) => c.type !== 0).map((c) => c.cardId);

  deps.onProgress?.(`Reading review history of ${reviewed.length} cards`);
  const extras: CardExtras = { lastReviewMs: await deps.anki.lastReviews(reviewed) };
  let fsrsCards = 0;
  if (reviewed.length && (await deps.anki.hasV1())) {
    extras.fsrs = await deps.anki.fsrsMemory(reviewed);
    fsrsCards = [...extras.fsrs.values()].filter(Boolean).length;
    if (fsrsCards) extras.decayByDeck = await presetDecays(deps.anki, allCards, extras.fsrs);
  }

  const pending = loaded.flatMap(({ source, notes, cards }) => {
    const byNote = new Map<number, CardInfo[]>();
    for (const c of cards) byNote.set(c.note, [...(byNote.get(c.note) ?? []), c]);
    return notes.map((note) => {
      const raw = note.fields[source.wordField]?.value ?? "";
      const memory = noteMemory(byNote.get(note.noteId) ?? [], extras);
      return { source, note, raw, cleaned: cleanField(raw), memory };
    });
  });
  deps.onProgress?.(`Analysing ${pending.length} headwords`);
  // A headword field longer than this is not a word (e.g. a pasted paragraph): skip it rather
  // than letting the server reject the whole batch (its per-term limit is 500 characters).
  const MAX_TERM = 200;
  const terms = await deps.analyzeTerms(
    pending.map((p) => (p.cleaned.length > MAX_TERM ? "" : p.cleaned)),
  );

  const notes: SnapshotNote[] = pending.map((p, i) => ({
    source: p.source,
    note: p.note,
    raw: p.raw,
    cleaned: p.cleaned,
    term: terms[i]!,
    studied: !p.memory.isNew,
    knowledge: classifyCard(p.memory, now),
    ...(p.memory.lastReviewMs !== undefined ? { lastReviewMs: p.memory.lastReviewMs } : {}),
  }));

  const byKey = new Map<string, SnapshotEntry>();
  const knowledgeOf = new Map<string, WordKnowledge>();
  for (const n of notes) {
    const gloss = n.source.glossField
      ? firstAlternative(cleanField(n.note.fields[n.source.glossField]?.value ?? ""))
      : "";
    const sentence = n.source.sentenceField
      ? firstSentence(n.note.fields[n.source.sentenceField]?.value ?? "")
      : "";
    // Cut both sides at the same index: only trust the translation when both fields have the
    // same number of sentences/lines, otherwise a mismatched half-translation would mislead.
    let sentenceTranslation = "";
    if (sentence && n.source.sentenceTranslationField) {
      const sRaw = n.note.fields[n.source.sentenceField!]?.value ?? "";
      const tRaw = n.note.fields[n.source.sentenceTranslationField]?.value ?? "";
      if (sentenceUnits(sRaw).length === sentenceUnits(tRaw).length) {
        sentenceTranslation = firstSentence(tRaw);
      }
    }
    for (const key of [n.term.key, ...n.term.aliases]) {
      if (!key) continue;
      const prev = byKey.get(key);
      const knowledge = mergeKnowledge(knowledgeOf.get(key), n.knowledge);
      knowledgeOf.set(key, knowledge);
      const entry: SnapshotEntry = {
        key,
        state: knowledge.state,
        pKnown: knowledge.pKnown,
        noteIds: [...new Set([...(prev?.noteIds ?? []), n.note.noteId])],
        decks: [...new Set([...(prev?.decks ?? []), n.source.deck])],
      };
      const last = Math.max(prev?.lastReviewMs ?? 0, n.lastReviewMs ?? 0);
      if (last > 0) entry.lastReviewMs = last;
      const g = prev?.gloss ?? (gloss || undefined);
      if (g) entry.gloss = g;
      const article = prev?.article ?? n.term.article ?? undefined;
      if (article) entry.article = article;
      const sen = prev?.sentence ?? (sentence || undefined);
      if (sen) {
        entry.sentence = sen;
        const tr = prev?.sentence ? prev.sentenceTranslation : sentenceTranslation || undefined;
        if (tr) entry.sentenceTranslation = tr;
      }
      byKey.set(key, entry);
    }
  }
  const entries = [...byKey.values()];
  deps.onProgress?.(`Snapshot: ${entries.length} words`);
  return {
    lang: deps.lang,
    candidates,
    sources: selected,
    entries,
    notes,
    cards: allCards.length,
    reviewedCards: reviewed.length,
    fsrsCards,
  };
}
