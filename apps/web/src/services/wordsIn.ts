/**
 * Words from Anki become Vuurtoren words, one card a word (spec S65): what a move, a deck file and
 * the steps in Settings share. Every step is an event of its own that leaves a correct state, so the
 * work can stop anywhere and a later run does the rest. It reads what is stored each time and keeps
 * no list of its own.
 */
import {
  type KeyedMeaning,
  type StarterWord,
  VUURTOREN_NOTETYPE,
  type WordToConvert,
  convertWordNote,
  convertedDeckOptions,
  keyOfMeaning,
  starterKey,
  starterKeys,
  wordsToConvert,
} from "@app/anki";
import type { KeyValueStorage } from "@app/ai";
import {
  type CardReview,
  DEFAULT_DECK_OPTIONS,
  type NativeNote,
  meaningKey,
  shortGloss,
  splitMeaningKey,
} from "@app/core";
import type { NativeWordNote, VuurtorenRepository } from "@app/db";
import type { GlossResult, NlpClient } from "@app/nlp-client";
import { breather } from "./breathe.js";
import { composeGlosses, mainSenses } from "./liveDictionary.js";
import { mergeGroup, mergedEvents, sameWord } from "./mergeWords.js";
import { loadStarterWords } from "./starterWords.js";

/** Anki words converted per event. */
const CONVERT_PER_EVENT = 300;
/** Words merged per event. Their answers are read and joined in one go. */
const MERGE_PER_EVENT = 25;

export interface WordsInDeps {
  repo: VuurtorenRepository;
  storage?: KeyValueStorage | undefined;
  nlp: () => Promise<NlpClient>;
  params: (lang: string) => Promise<number[]>;
  /** Saves a file with every card, before the first merge. */
  backup: () => Promise<void>;
}

/** What we know of a word that has no meaning of its own on a card yet. */
interface Known {
  starter?: StarterWord;
  dict?: { gloss: string; article?: string; zipf?: number };
}

/** An Anki word note, and the card it would become. */
export interface Candidate {
  word: WordToConvert;
  known: Known;
  /** The key of its meaning. */
  key: string;
  /** Set when that is not the word's own meaning. */
  meaning?: KeyedMeaning;
  /** The dictionary has to say first what it means, and the server is away. */
  waiting: boolean;
}

export interface Look {
  candidates: Candidate[];
  /** Notes of an Anki note type, words or not. */
  ankiNotes: number;
}

/** The Vuurtoren note a candidate becomes, or null when no one knows the word. */
export const madeOf = ({ word, known, meaning }: Candidate) =>
  convertWordNote(word.note, known.starter, known.dict, meaning);

/** Whether we know the word, so that it can become a Vuurtoren word. */
export const knownWord = ({ meaning, known }: Candidate): boolean =>
  meaning ? meaning.gloss !== "" : !!(known.starter || known.dict);

export function createWordsIn(deps: WordsInDeps) {
  const { repo } = deps;

  /** The dictionary's entries and frequencies; null without a language server. */
  async function ask(lang: "nl", words: string[], rare: string[]) {
    if (!words.length) return { glosses: {} as GlossResult, zipf: new Map<string, number>() };
    try {
      const nlp = await deps.nlp();
      const [glosses, analysed] = await Promise.all([
        nlp.gloss(lang, words),
        rare.length ? nlp.analyzeText(lang, rare) : [],
      ]);
      const zipf = new Map<string, number>();
      rare.forEach((key, i) => {
        const z = analysed[i]?.tokens.find((t) => t.is_word)?.zipf;
        if (z) zipf.set(key, z);
      });
      return { glosses, zipf };
    } catch {
      return null;
    }
  }

  /** The Anki word notes that can become Vuurtoren words, each with the meaning it is for. */
  async function look(lang: "nl"): Promise<Look> {
    const col = await repo.nativeCollection(lang, [], { reviews: false });
    const words = wordsToConvert(col);
    const isOwn = (n: NativeNote) => n.notetypeId === VUURTOREN_NOTETYPE.id;
    const ankiNotes = col.notes.filter((n) => !isOwn(n)).length;
    if (!words.length) return { candidates: [], ankiNotes };
    const starter = new Map<string, StarterWord>();
    for (const w of await loadStarterWords())
      if (!starter.has(starterKey(w))) starter.set(starterKey(w), w);
    const lemmaOf = (n: NativeNote) => splitMeaningKey(n.key ?? "").lemma;
    const lemmas = [...new Set(words.map((w) => lemmaOf(w.note)))];
    const answer = await ask(
      lang,
      lemmas,
      lemmas.filter((l) => !starter.has(l)),
    );
    // The meanings the learner's own cards hold count like the ones we list.
    const held = new Map<string, KeyedMeaning[]>();
    for (const n of col.notes) {
      if (!isOwn(n) || !n.key || !n.gloss) continue;
      const list = held.get(lemmaOf(n)) ?? [];
      list.push({ key: n.key, gloss: n.gloss });
      held.set(lemmaOf(n), list);
    }
    const facts = new Map(
      lemmas.map((lemma) => {
        const s = starter.get(lemma);
        const entries = answer?.glosses[lemma];
        const known: Known = s ? { starter: s } : {};
        const senses = composeGlosses(null, entries, s?.pos ?? "").glosses;
        const entry = s ? undefined : entries?.find((e) => e.glosses.length);
        // One meaning a card: the first. Its other ones have a card of their own.
        const gloss = entry ? shortGloss(senses.length ? senses : entry.glosses, 1) : "";
        const zipf = answer?.zipf.get(lemma);
        if (gloss)
          known.dict = {
            gloss,
            ...(entry?.article ? { article: entry.article } : {}),
            ...(zipf ? { zipf } : {}),
          };
        const main = s?.gloss ?? gloss;
        const meanings: KeyedMeaning[] = main ? [{ key: lemma, gloss: main }] : [];
        meanings.push(...(held.get(lemma) ?? []));
        if (s?.second) {
          const key = starterKeys(s)[1]!;
          meanings.push({ key, gloss: s.second.gloss }, { key, gloss: s.second.sense });
        }
        const own = new Set(mainSenses(senses, main ? [main] : []));
        for (const sense of senses)
          meanings.push({ key: own.has(sense) ? lemma : meaningKey(lemma, sense), gloss: sense });
        return [lemma, { known, meanings }];
      }),
    );
    const candidates = words.map((word): Candidate => {
      const { note } = word;
      const lemma = lemmaOf(note);
      const { known, meanings } = facts.get(lemma)!;
      // A key of a meaning is one the learner chose.
      const key = note.key === lemma ? keyOfMeaning(note, meanings) : note.key!;
      const other = key !== lemma;
      const gloss = meanings.find((m) => m.key === key)?.gloss ?? note.gloss ?? "";
      return {
        word,
        known,
        key,
        ...(other ? { meaning: { key, gloss } } : {}),
        waiting: !answer && !known.starter && !other,
      };
    });
    return { candidates, ankiNotes };
  }

  /** Make the known ones Vuurtoren words; returns how many. */
  async function convert(
    lang: string,
    { candidates }: Look,
    onProgress?: (done: number, total: number) => void,
  ): Promise<number> {
    const breathe = breather();
    const known = candidates.filter(knownWord);
    let done = 0;
    for (let i = 0; i < known.length; i += CONVERT_PER_EVENT) {
      const notes: NativeNote[] = [];
      const cards: { id: number; deck: string; position: number }[] = [];
      for (const c of known.slice(i, i + CONVERT_PER_EVENT)) {
        await breathe();
        const made = await madeOf(c);
        if (!made) continue;
        notes.push(made.note);
        for (const { id, position } of c.word.cards)
          // A card the learner put first stays first.
          cards.push({ id, deck: made.deck, position: position < 0 ? position : made.position });
      }
      await repo.append({
        type: "NativeNotesConverted",
        lang,
        notetypes: [VUURTOREN_NOTETYPE],
        decks: [...new Set(cards.map((c) => c.deck))].map((name) => ({
          name,
          options: convertedDeckOptions(name),
        })),
        notes,
        cards,
      });
      done += notes.length;
      onProgress?.(done, known.length);
    }
    return done;
  }

  /** Each group of notes becomes one, a few words an event. */
  async function mergeNotes(
    lang: string,
    groups: readonly NativeWordNote[][],
    backup = true,
  ): Promise<void> {
    if (!groups.length) return;
    // Anki and a deck file still have what came from them. Answers given here are only here.
    const ours = groups.some((g) => g.some((n) => n.origin === "vuurtoren" && n.reviews > 0));
    if (backup && ours && (await repo.nativeMerged(lang)).notes.size === 0) await deps.backup();
    const breathe = breather();
    const col = await repo.nativeCollection(lang, [], { reviews: false });
    const options = new Map(col.decks.map((d) => [d.name, d.options]));
    const params = await deps.params(lang);
    const cardsOf = new Map<number, typeof col.cards>();
    for (const c of col.cards) {
      const list = cardsOf.get(c.noteId);
      if (list) list.push(c);
      else cardsOf.set(c.noteId, [c]);
    }
    for (let i = 0; i < groups.length; i += MERGE_PER_EVENT) {
      const some = groups
        .slice(i, i + MERGE_PER_EVENT)
        .map((group) => ({ group, cards: group.flatMap((n) => cardsOf.get(n.note.id) ?? []) }));
      const reviews = new Map<number, CardReview[]>();
      const ids = some.flatMap((s) => s.cards.map((c) => c.id));
      for (const r of await repo.nativeCardReviews(lang, ids)) {
        const list = reviews.get(r.cardId);
        if (list) list.push(r);
        else reviews.set(r.cardId, [r]);
      }
      const merges = [];
      for (const { group, cards } of some) {
        await breathe();
        merges.push(
          mergeGroup(group, {
            cards,
            reviews,
            options: (deck) => options.get(deck) ?? DEFAULT_DECK_OPTIONS,
            params,
          }),
        );
      }
      for (const e of mergedEvents(lang, merges)) await repo.append(e);
    }
  }

  /**
   * The notes that hold a word: Vuurtoren's own, and Anki's word notes. A cloze or a sentence is
   * none, also when it has a key.
   */
  async function wordNotes(lang: string, candidates: readonly Candidate[]) {
    const anki = new Set(candidates.map((c) => c.word.note.id));
    return (await repo.nativeWordNotes(lang)).filter(
      (n) => n.note.notetypeId === VUURTOREN_NOTETYPE.id || anki.has(n.note.id),
    );
  }

  /**
   * One card for every word held twice; returns how many words. A note whose meaning is not known
   * yet, or that is still under another key than its meaning's, waits until it is converted.
   */
  async function mergeSame(lang: string, { candidates }: Look, backup = true): Promise<number> {
    const early = new Set(
      candidates.filter((c) => c.waiting || c.key !== c.word.note.key).map((c) => c.word.note.id),
    );
    const notes = (await wordNotes(lang, candidates)).filter(
      (n) => n.note.notetypeId === VUURTOREN_NOTETYPE.id || !early.has(n.note.id),
    );
    const groups = sameWord(notes);
    await mergeNotes(lang, groups, backup);
    return groups.length;
  }

  const key = (lang: string) => `vuurtoren.wordsIn.${lang}`;
  const saved = (lang: string): string | null => {
    try {
      return deps.storage?.getItem(key(lang)) ?? null;
    } catch {
      return null;
    }
  };
  const save = (lang: string, value: string | null) => {
    try {
      if (value === null) deps.storage?.removeItem(key(lang));
      else deps.storage?.setItem(key(lang), value);
    } catch {
      // Blocked storage: the step in Settings does the rest.
    }
  };
  /** The Anki words that no dictionary knew, so they are asked for once. */
  const unknownMark = async (lang: string) =>
    JSON.stringify({
      db: repo.deviceId,
      ids: (await repo.nativeUnconverted(lang)).map((n) => n.id),
    });

  const stopped = (lang: string) => saved(lang) === repo.deviceId;

  /** From here on `finish` has something to do, until `all` is through. True: a run stopped before. */
  function begin(lang: string): boolean {
    const before = stopped(lang);
    save(lang, repo.deviceId);
    return before;
  }

  /**
   * Every step: ordinary words, then one card each, then `last`. `backup`: save a file before a first
   * merge.
   */
  async function all(
    lang: "nl",
    o: {
      backup?: boolean;
      onProgress?: ((done: number, total: number) => void) | undefined;
      last?: () => Promise<void>;
    } = {},
  ) {
    begin(lang);
    const found = await look(lang);
    const done = await convert(lang, found, o.onProgress);
    const merged = await mergeSame(lang, found, o.backup ?? false);
    await o.last?.();
    const waiting = found.candidates.some((c) => c.waiting);
    save(lang, waiting ? null : await unknownMark(lang));
    return { done, merged, waiting };
  }

  /**
   * At the start of the app: the rest of a move that stopped, and words that waited for the language
   * server. Words of the levels that are still Anki cards belong to someone who moved in with 0.4.x
   * and did not want them converted, so then nothing happens. `last` is for a move that stopped.
   */
  async function finish(
    lang: "nl",
    last: () => Promise<void>,
  ): Promise<{ done: number; merged: number; waiting: boolean }> {
    const none = { done: 0, merged: 0, waiting: false };
    if (stopped(lang)) return all(lang, { last });
    const left = await repo.nativeUnconverted(lang);
    if (!left.length || saved(lang) === (await unknownMark(lang))) return none;
    const levels = new Set((await loadStarterWords()).map(starterKey));
    if (left.some((n) => levels.has(splitMeaningKey(n.key).lemma))) return none;
    return all(lang);
  }

  return { look, all, begin, finish, mergeNotes, mergeSame, wordNotes };
}
