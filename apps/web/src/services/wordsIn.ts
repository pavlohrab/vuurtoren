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
  /**
   * Saves a file with every card, before the first merge, and returns its name; nothing when no
   * file was saved. It never fails.
   */
  backup: () => Promise<string | undefined>;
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

/** What this device remembers of the words that came in. */
interface Mark {
  /** The database it is about. */
  db: string;
  /** A run began, and did not end yet. */
  begun?: true;
  /** Anki notes that stay as they are: their owner moved in with 0.4.x and skipped Convert. */
  kept: number[];
  /** The other Anki words after the last run, which no dictionary knew. They are asked for once. */
  asked?: number[];
  /** The file saved before the first merge. `said`: the person has heard what was joined. */
  backup?: { file: string; said?: true };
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

  /**
   * The Anki word notes that can become Vuurtoren words, each with the meaning it is for. Not the
   * ones in `kept`.
   */
  async function look(lang: "nl", kept: readonly number[] = []): Promise<Look> {
    const col = await repo.nativeCollection(lang, [], { reviews: false });
    const stay = new Set(kept);
    const words = wordsToConvert(col).filter((w) => !stay.has(w.note.id));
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
      const { article } = composeGlosses(null, answer?.glosses[lemmaOf(n)], "", n.key);
      list.push({ key: n.key, gloss: n.gloss, ...(article ? { article } : {}) });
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
          if (own.has(sense)) meanings.push({ key: lemma, gloss: sense });
          else {
            const key = meaningKey(lemma, sense);
            const { article } = composeGlosses(null, entries, "", key);
            meanings.push({ key, gloss: sense, ...(article ? { article } : {}) });
          }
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

  /**
   * Each group of notes becomes one, a few words an event. Before the first merge there is a backup,
   * unless the caller saved one (`backup` false).
   */
  async function mergeNotes(
    lang: string,
    groups: readonly NativeWordNote[][],
    backup = true,
  ): Promise<void> {
    if (!groups.length) return;
    if (backup && !readMark(lang).backup && (await repo.nativeMerged(lang)).notes.size === 0) {
      const file = await deps.backup();
      if (file) saveMark(lang, { ...readMark(lang), backup: { file } });
    }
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

  const storageKey = (lang: string) => `vuurtoren.wordsIn.${lang}`;
  function readMark(lang: string): Mark {
    const none: Mark = { db: repo.deviceId, kept: [] };
    try {
      const mark = JSON.parse(deps.storage?.getItem(storageKey(lang)) ?? "null") as Mark | null;
      return mark?.db === repo.deviceId ? mark : none;
    } catch {
      return none;
    }
  }
  /** Writes what a run is about. The file that was saved stays in the mark. */
  const saveMark = (lang: string, mark: Omit<Mark, "db">) => {
    const { backup } = readMark(lang);
    try {
      deps.storage?.setItem(
        storageKey(lang),
        JSON.stringify({ backup, ...mark, db: repo.deviceId }),
      );
    } catch {
      // Blocked storage: the step in Settings does the rest.
    }
  };

  /** The name of the saved file, while the person has not heard what was joined. */
  const unsaid = (lang: string): string | undefined => {
    const { backup } = readMark(lang);
    return backup?.said ? undefined : backup?.file;
  };
  const said = (lang: string) => {
    const mark = readMark(lang);
    if (mark.backup) saveMark(lang, { ...mark, backup: { ...mark.backup, said: true } });
  };

  /** Whether one of these Anki notes has a word of the levels. */
  async function levelWord(notes: readonly { key: string }[]): Promise<boolean> {
    if (!notes.length) return false;
    const levels = new Set((await loadStarterWords()).map(starterKey));
    return notes.some((n) => levels.has(splitMeaningKey(n.key).lemma));
  }

  /**
   * Before anything is stored: from here on `finish` has something to do, until `all` is through.
   * `here`: the words live in Vuurtoren already. Words of the levels that are still Anki cards then
   * mean that the learner skipped Convert, so what they have now stays as it is (`kept`), also in a
   * run after a stop. `again`: a run stopped before.
   */
  async function begin(lang: string, here: boolean): Promise<{ again: boolean; kept: number[] }> {
    const mark = readMark(lang);
    const again = mark.begun === true;
    let kept = here ? mark.kept : [];
    if (here && !again) {
      const left = await repo.nativeUnconverted(lang);
      if (await levelWord(left.filter((n) => !kept.includes(n.id)))) kept = left.map((n) => n.id);
    }
    saveMark(lang, { begun: true, kept });
    return { again, kept };
  }

  /** Every step: ordinary words, then one card each, then `last`. */
  async function all(
    lang: "nl",
    o: {
      /** The notes that stay as they are (`begin`). */
      kept?: readonly number[];
      /** False: the caller saved a backup. */
      backup?: boolean;
      onProgress?: ((done: number, total: number) => void) | undefined;
      last?: () => Promise<void>;
    } = {},
  ) {
    const kept = [...(o.kept ?? [])];
    saveMark(lang, { begun: true, kept });
    const found = await look(lang, kept);
    const done = await convert(lang, found, o.onProgress);
    const merged = await mergeSame(lang, found, o.backup);
    await o.last?.();
    const waiting = found.candidates.some((c) => c.waiting);
    const stay = new Set(kept);
    const left = (await repo.nativeUnconverted(lang)).map((n) => n.id);
    saveMark(lang, {
      kept: left.filter((id) => stay.has(id)),
      ...(waiting ? {} : { asked: left.filter((id) => !stay.has(id)) }),
    });
    return { done, merged, waiting };
  }

  /**
   * At the start of the app: the rest of a move that stopped, words that waited for the language
   * server, and words that are there twice since another device's cards came in. Words of the levels
   * that are still Anki cards belong to someone who moved in with 0.4.x and did not want them
   * converted, so Anki's cards then stay as they are. `last` is for a move that stopped.
   */
  async function finish(
    lang: "nl",
    last: () => Promise<void>,
  ): Promise<{ done: number; merged: number; waiting: boolean }> {
    const mark = readMark(lang);
    const { kept } = mark;
    if (mark.begun) return all(lang, { kept, last });
    const others = (await repo.nativeUnconverted(lang)).filter((n) => !kept.includes(n.id));
    const left = (await levelWord(others)) ? [] : others;
    const open = new Set(left.map((n) => n.id));
    const doubles = groupByKey(
      (await repo.nativeSameKey(lang)).filter((n) => n.ordinary || open.has(n.id)),
    );
    const asked = JSON.stringify(mark.asked) === JSON.stringify([...open]);
    const rest = open.size > 0 && (!asked || doubles.some((g) => g.some((n) => open.has(n.id))));
    // The collection is only read when the server can say what these words mean.
    const waiting = rest && !(await ask(lang, [splitMeaningKey(left[0]!.key).lemma], []));
    if (rest && !waiting) return all(lang, { kept });
    if (!doubles.some((g) => g.filter((n) => n.ordinary).length > 1))
      return { done: 0, merged: 0, waiting };
    const groups = sameWord(await wordNotes(lang, []));
    await mergeNotes(lang, groups);
    return { done: 0, merged: groups.length, waiting };
  }

  return { look, all, begin, finish, mergeNotes, mergeSame, wordNotes, unsaid, said };
}

/** The notes of one key, two or more. */
function groupByKey<N extends { key: string }>(notes: readonly N[]): N[][] {
  const out = new Map<string, N[]>();
  for (const n of notes) out.set(n.key, [...(out.get(n.key) ?? []), n]);
  return [...out.values()].filter((g) => g.length > 1);
}
