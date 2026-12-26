/**
 * Words: the inspector entry of a word (with its live Anki state), the words of a text, the
 * Words list, word actions (Add to Anki, learn next, mark known, word state), the Anki sync
 * and Claude's suggested words.
 */
import {
  type AnkiConnectClient,
  type NoteCardStatus,
  addWord,
  heldWords,
  removeNativeWord,
  cardStatus,
  highlightSentence,
  markKnown,
  resetToAnkiState,
  setAppWordState,
  type StarterWord,
  starterKey,
  starterSecond,
  starterSecondNote,
  starterTags,
  studyFirst,
  withListedArticle,
} from "@app/anki";
import {
  type AnalyzedToken,
  type CardHistory,
  contextGloss,
  DEFAULT_FSRS_PARAMS,
  hasDetachedParticle,
  senseInSentence,
  separableInSentence,
  furtherSentences,
  type InspectorReview,
  type NativeNote,
  notYet,
  sameText,
  isMeaningKey,
  meaningInSentence,
  meaningKey,
  splitMeaningKey,
  normalizeKey,
  profileMode,
  reviewHistory,
  splitVerbs,
  studyDayStart,
  tokenKey,
  type WordState,
} from "@app/core";
import { type Asked, type Kept, keepsNothing } from "./asked.js";
import type { AppEvent, VuurtorenRepository, WordInfo } from "@app/db";
import type { NlpClient, NlpLang } from "@app/nlp-client";
import {
  activitySince,
  groupActivity,
  groupStudyDays,
  knownByWeek,
  knownLemmaCards,
} from "./activity.js";
import { CHART_WEEKS, addedAndKnown, weeksFromMonday } from "./progressData.js";
import { absentAnki, ankiFromStatus, unavailableAnki } from "./ankiState.js";
import { DEGRADED_MESSAGES, clearDegraded, reportDegraded } from "./degraded.js";
import {
  type AlignedMeaning,
  type Dictionary,
  IN_SENTENCE,
  type LiveDictionary,
  composeGlosses,
  entryOfMeaning,
  mainSenses,
  sameMeaning,
} from "./liveDictionary.js";
import type { LearnerCache } from "./liveLearner.js";
import type { LiveProfile } from "./liveProfile.js";
import type { LiveTexts } from "./liveTexts.js";
import { type AddOptions, TALK_SOURCE } from "./profileTypes.js";
import { suggestionEntry } from "./suggestions.js";
import { sentenceSpans } from "../sentence.js";
import { newsRefOf } from "./news.js";
import { storySlugOf } from "./stories.js";
import { particlePlace, pickTextWords } from "./textWordSet.js";
import type {
  AppServices,
  InspectorEntry,
  KnownUndo,
  LearnUndo,
  WrittenCard,
  LearnerSummary,
  ReadingView,
  TextWordItem,
} from "./types.js";

/** How long opening a word waits for Anki before showing "Anki not reachable". */
const INSPECT_TIMEOUT_MS = 3000;
/** The review asks for many notes at once, so it waits a little longer than one word does. */
const REVIEW_TIMEOUT_MS = 5000;

/**
 * The keys of the meanings a word's own card holds: every dictionary sense that a part of the
 * card's English says, or of the starter word's (held or not yet), by the same match
 * the reader uses. With neither, or when none matches, the dictionary's first sense.
 */
function mainKeys(
  word: string,
  info: WordInfo | null,
  senses: readonly string[],
  starter: StarterWord | undefined,
): Set<string> {
  const glosses = [info?.noteIds.length ? info.gloss : undefined, starter?.gloss].filter(
    (g): g is string => !!g,
  );
  return new Set(mainSenses(senses, glosses).map((s) => meaningKey(word, s)));
}

/** A new word's occurrence worth a look for its meaning: its lemma, its text and token. */
interface MetToken {
  lemma: string;
  v: ReadingView;
  i: number;
}

/** Where a meaning was met. */
interface Spot {
  sentence: string;
  highlight: [number, number];
}

/**
 * Add the occurrences of a text's new words that have an English to tell their meaning: from the
 * text's stored extras, or from a bundled story's pairs. Nothing is asked for here.
 */
function addMetTokens(into: Map<string, MetToken[]>, v: ReadingView): void {
  const bundled = !!storySlugOf(v.text.sourceRef) || !!newsRefOf(v.text.sourceRef);
  for (const p of v.plans.flatMap((plan) => plan.tokens)) {
    const t = v.tokens[p.i];
    // A detached particle stands for its verb, which has its own token.
    if (!p.key || !t || !t.is_word || t.particle_of !== null) continue;
    if (!bundled && !v.english?.has(t.i)) continue;
    const list = into.get(p.key);
    const one = { lemma: t.lemma, v, i: t.i };
    if (list) list.push(one);
    else into.set(p.key, [one]);
  }
}

/**
 * The meaning a word's own card is for: its English can hold two meanings ("to keep, to hold"), the
 * first of which that is a meaning of the dictionary's; a card with no English is
 * the first meaning. Null: the card's English is none of the dictionary's.
 */
function cardSense(info: WordInfo, senses: readonly string[]): string | null {
  if (!info.gloss) return senses[0] ?? null;
  return (
    info.gloss
      .split(/[,;]/)
      .map((part) => senseInSentence(part, senses))
      .find((s) => s !== null) ?? null
  );
}

/** The inspector entry of one word occurrence; shared by `inspect` and `textWords`. */
function describeWord(
  v: ReadingView,
  t: AnalyzedToken,
  spans: Map<number, [number, number]>,
  w: {
    key: string;
    info: WordInfo | null;
    label: InspectorEntry["label"];
    dict: Dictionary;
    anki: InspectorEntry["anki"];
  },
): InspectorEntry {
  const [s0, s1] = spans.get(t.sent) ?? [t.start, t.end];
  const { glosses, article, glossNote } = composeGlosses(w.info, w.dict[t.lemma], t.pos, w.key);
  const entry: InspectorEntry = {
    textId: v.text.id,
    tokenIndex: t.i,
    surface: t.text,
    lemma: t.lemma,
    key: w.key,
    label: w.label,
    state: w.info?.state ?? "unknown",
    pKnown: w.info?.pKnown ?? 0,
    pos: t.pos,
    glosses,
    decks: w.info?.decks ?? [],
    inAnki: w.info?.source === "anki" || w.info?.addedNoteId !== undefined,
    anki: w.anki,
    sentence: v.text.content.slice(s0, s1),
    sentenceHighlight: [t.start - s0, t.end - s0],
  };
  if (article) entry.article = article;
  if (glossNote) entry.glossNote = glossNote;
  if (w.info?.appLearning) entry.appLearning = true;
  if (t.zipf > 0) entry.zipf = t.zipf;
  return entry;
}

export interface LiveWordsDeps {
  repo: VuurtorenRepository;
  lang: () => Promise<string>;
  /** Keeps "I know it" while the word is read (asked.ts). */
  asked?: Asked;
  anki: (timeoutMs?: number) => Promise<AnkiConnectClient>;
  learner: LearnerCache;
  dictionary: LiveDictionary;
  texts: LiveTexts;
  profile: LiveProfile["current"];
  /** The confirmed Anki sources of the language profile, read from Anki. */
  ankiSnapshot: LiveProfile["snapshot"];
  /** A new Anki snapshot was imported: card glosses and plans are stale. */
  synced: () => void;
  /** The language server (lemmas of a sentence for `inspectForm`). */
  nlp: () => Promise<NlpClient>;
  /**
   * A word's English from its sentence's word pairs, offline: a bundled story's for any word,
   * the text's extras' joined pair for a separable verb ("geeft … op" → "give up"). Undefined
   * otherwise; null when the pair is no meaning. With `ask` the server gives the joined pair of a
   * text that has no extras yet.
   */
  pairAlign?: (
    text: {
      id: string;
      content: string;
      sourceRef?: string | undefined;
      analyzerVersion?: string | null | undefined;
    },
    tokens: AnalyzedToken[],
    i: number,
    ask?: boolean,
  ) => Promise<AlignedMeaning | null | undefined>;
  /**
   * Native mode: the words of today's cards, the ones Due today counts (new ones too), with the
   * time each came due, earliest first (Words → Due).
   */
  todayWords: () => Promise<{ key: string; due: number }[]>;
  /** The starter word list, for the second meanings it gives a card of their own. */
  starterWords?: () => Promise<StarterWord[]>;
  /** The common words below the level the learner chose. */
  belowLevel?: () => Promise<ReadonlySet<string>>;
  /** A bundled story's English per sentence (empty for other texts): works offline. */
  storyLines?: (
    text: { content: string; sourceRef?: string | undefined },
    tokens: AnalyzedToken[],
  ) => Promise<Map<number, string>>;
}

/** What a card change says about the cards merged into it (NativeCardChange.merged). */
const mergedField = (merged: number[] | undefined) => (merged?.length ? { merged } : {});

export function createLiveWords(deps: LiveWordsDeps) {
  const { repo, lang, anki, learner, dictionary, texts } = deps;
  const record = (e: Parameters<typeof repo.append>[0]) => repo.append(e);

  /**
   * A starter word's second meaning not held yet: the starter's own note, so its level, added
   * later, skips it.
   */
  async function starterSecondOf(entry: InspectorEntry, tags: readonly string[]) {
    if (!entry.meaning || !deps.starterWords) return undefined;
    const w = starterSecond(await deps.starterWords(), entry.meaning.wordKey, entry.meaning.gloss);
    return w ? starterSecondNote(w, starterTags(tags)) : undefined;
  }

  /** The learner's words with the article of their own meaning (`withListedArticle`). */
  async function withArticles(infos: WordInfo[]): Promise<WordInfo[]> {
    if (!deps.starterWords || !infos.some((w) => isMeaningKey(w.key))) return infos;
    const words = await deps.starterWords();
    return infos.map((w) => withListedArticle(words, w));
  }
  const listedWord = async (info: WordInfo | null) =>
    info ? (await withArticles([info]))[0]! : null;

  /** The article for the card of `entry`: of the meaning it teaches, when that is another one. */
  async function articleFor(entry: InspectorEntry): Promise<string | undefined> {
    if (!entry.meaning) return entry.pos === "NOUN" ? entry.article : undefined;
    const dict = await dictionary.dictionaryFor([entry.lemma]);
    return composeGlosses(null, dict[entry.lemma], entry.pos, entry.key).article;
  }

  /** The add request for a reader word (used by Add to Anki and Mark known). */
  const addRequest = async (entry: InspectorEntry, opts?: AddOptions) => {
    const v = await texts.view(entry.textId);
    const article = await articleFor(entry);
    const word = article ? `${article} ${entry.lemma}` : entry.lemma;
    const profile = await deps.profile();
    const note = await starterSecondOf(entry, profile.tags);
    return {
      profile,
      ...(note ? { note } : {}),
      held: heldWords(repo),
      // Words from an AI story go to the profile's AI deck, other texts to the reading deck.
      context: {
        source:
          opts?.from ?? (v?.text.sourceKind === "ai" ? ("ai" as const) : ("reading" as const)),
        ...(opts?.deck ? { deck: opts.deck } : {}),
      },
      word,
      key: entry.key,
      sentence: highlightSentence(entry.sentence, ...entry.sentenceHighlight),
      // A meaning's card teaches that meaning (its key's English), not the sentence's wording.
      ...((entry.meaning?.gloss ?? entry.glosses[0])
        ? { gloss: entry.meaning?.gloss ?? entry.glosses[0] }
        : {}),
      ...(entry.sentenceTranslation ? { sentenceTranslation: entry.sentenceTranslation } : {}),
      ...(opts?.from ? { source: TALK_SOURCE } : v ? { source: v.text.title } : {}),
    };
  };

  /** Native mode: Vuurtoren holds the cards (read from the database, never from Anki). */
  const native = async (): Promise<boolean> => profileMode(await deps.profile()) === "native";

  /** The state of words' cards in native mode, shaped like the live Anki state. */
  async function nativeCards(infos: (WordInfo | null)[]): Promise<InspectorEntry["anki"][]> {
    const ids = [...new Set(infos.flatMap((i) => i?.noteIds ?? []))];
    const notes = await repo.nativeNoteStatus(await lang(), ids, Date.now());
    const byId = new Map(notes.map((n) => [n.noteId, n]));
    return infos.map((info) => ({
      ...(info && info.noteIds.length
        ? ankiFromStatus(
            info,
            info.noteIds.flatMap((id) => byId.get(id) ?? []),
          )
        : absentAnki(info)),
      native: true,
    }));
  }

  /** Native mode: a word's latest answers with the interval each gave (the inspector). */
  async function nativeHistory(
    cardIds: number[],
  ): Promise<{ reviews: InspectorReview[]; since?: number }> {
    if (cardIds.length === 0) return { reviews: [] };
    const l = await lang();
    const all = await repo.nativeCardReviews(l, cardIds);
    if (all.length === 0) return { reviews: [] };
    const params = (await repo.fsrsParams(l))?.params ?? [...DEFAULT_FSRS_PARAMS];
    const cards: CardHistory[] = [];
    for (const id of cardIds) {
      const v = await repo.nativeCard(l, id);
      if (!v) continue;
      cards.push({
        reviews: all.filter((r) => r.cardId === id),
        schedule: v.card.schedule,
        options: v.options,
      });
    }
    // A manual change (rating 0) is not an answer.
    const answered = all.filter((r) => r.rating !== 0).map((r) => r.at);
    return {
      reviews: reviewHistory(cards, params, 10),
      ...(answered.length ? { since: Math.min(...answered) } : {}),
    };
  }

  /** Native mode: what the word's cards keep beside the meaning and sentence they show. */
  async function furtherOf(cardIds: number[]): Promise<InspectorEntry["anki"]["further"]> {
    const l = await lang();
    const notes = new Map<number, NativeNote>();
    for (const id of cardIds) {
      const note = (await repo.nativeCard(l, id))?.note;
      if (note?.more) notes.set(note.id, note);
    }
    const held = [...notes.values()];
    const sentences = held.map(furtherSentences);
    const before = sentences.flatMap((s) => s.before);
    const after = sentences.flatMap((s) => s.after);
    const texts = notYet(
      [],
      held.flatMap((n) => [...(n.more?.glosses ?? []), ...(n.more?.fields ?? [])]),
      sameText,
    );
    return before.length || after.length || texts.length ? { before, after, texts } : undefined;
  }

  /** Native mode: the last thing done with this known word was "I know it", not an answer. */
  async function knownByYou(info: WordInfo): Promise<boolean> {
    const l = await lang();
    const [marks, now] = await Promise.all([repo.knownMarks(l), repo.nativeWordsNow(l)]);
    const word = now.get(info.key) ?? info.key;
    const at = marks.find((m) => m.key === word)?.at;
    if (at === undefined || at <= (info.evidence?.lastAt ?? 0)) return false;
    const notes = await repo.nativeNoteStatus(l, info.noteIds, Date.now());
    const cardIds = notes.flatMap((n) => n.cards.map((c) => c.cardId));
    const reviews = await repo.nativeCardReviews(l, cardIds);
    // A manual change (rating 0) is not an answer.
    return !reviews.some((r) => r.rating !== 0 && r.at >= at);
  }

  /** Live Anki state of a word; "unavailable" (with the reason) if Anki cannot answer in time. */
  async function liveAnki(info: WordInfo | null): Promise<InspectorEntry["anki"]> {
    if (await native()) {
      const state = (await nativeCards([info]))[0]!;
      if (info?.state === "known" && (await knownByYou(info))) state.knownByYou = true;
      const further = await furtherOf(state.cardIds);
      if (further) state.further = further;
      const { reviews, since } = await nativeHistory(state.cardIds);
      return reviews.length ? { ...state, reviews, ...(since ? { since } : {}) } : state;
    }
    if (!info || info.noteIds.length === 0) return absentAnki(info);
    try {
      const { notes } = await cardStatus(await anki(INSPECT_TIMEOUT_MS), info.noteIds);
      clearDegraded("anki");
      return ankiFromStatus(info, notes);
    } catch (e) {
      reportDegraded("anki", DEGRADED_MESSAGES.anki, e);
      return unavailableAnki(info, e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Live Anki state for many words with ONE request; if Anki cannot answer in time every word is
   * "unavailable" (with the reason), so no action is offered that would fail.
   */
  async function liveAnkiBatch(infos: (WordInfo | null)[]): Promise<InspectorEntry["anki"][]> {
    if (await native()) return nativeCards(infos);
    const ids = [...new Set(infos.flatMap((i) => i?.noteIds ?? []))];
    let notes: NoteCardStatus[] = [];
    try {
      const client = await anki(REVIEW_TIMEOUT_MS);
      // With no notes to ask about, a version call still tells whether Anki is reachable.
      if (ids.length) notes = (await cardStatus(client, ids)).notes;
      else if (infos.length) await client.version();
      if (infos.length) clearDegraded("anki");
    } catch (e) {
      reportDegraded("anki", DEGRADED_MESSAGES.anki, e);
      const reason = e instanceof Error ? e.message : String(e);
      return infos.map((i) => unavailableAnki(i, reason));
    }
    const byId = new Map(notes.map((n) => [n.noteId, n]));
    return infos.map((info) =>
      info && info.noteIds.length
        ? ankiFromStatus(
            info,
            info.noteIds.flatMap((id) => byId.get(id) ?? []),
          )
        : absentAnki(info),
    );
  }

  /**
   * The word itself, with no card of its own, studied only as meanings: those, instead of a
   * second card for the word (9571d373).
   */
  async function addStudiedMeanings(entry: InspectorEntry): Promise<void> {
    const meanings = (await repo.words(await lang(), { query: `${entry.key}~` })).filter(
      (m) => m.noteIds.length > 0,
    );
    if (meanings.length)
      entry.studiedMeanings = meanings.map((m) => ({
        key: m.key,
        gloss: m.gloss ?? splitMeaningKey(m.key).sense ?? "",
        state: m.state,
      }));
  }

  /**
   * The English of the card the main button studies, for its label: the meaning's when the entry is
   * one, else the word card's own, else the first meaning shown (a new card).
   */
  function studyGloss(
    entry: InspectorEntry,
    info: WordInfo | null | undefined,
  ): string | undefined {
    return (
      entry.meaning?.gloss ?? (info?.noteIds.length ? info.gloss : undefined) ?? entry.glosses[0]
    );
  }

  /**
   * Your own cards: each meaning of a word with two or more, its key and its card, so any meaning
   * can be studied from the card. The meaning the word's card is for (its English
   * says it; a card with no English is the first meaning) keeps the word's key and card.
   */
  async function addSenseCards(
    entry: InspectorEntry,
    word: { key: string; info?: WordInfo | null; anki?: InspectorEntry["anki"] },
    senses: string[],
  ): Promise<void> {
    if (senses.length < 2 || !(await native())) return;
    const { key } = word;
    const info = word.info === undefined ? await repo.word(await lang(), key) : word.info;
    const wordAnki = word.anki ?? (await nativeCards([info]))[0]!;
    const own = info?.noteIds.length ? cardSense(info, senses) : null;
    const keys = senses.map((s) => (s === own ? key : meaningKey(key, s)));
    const others = [...new Set(keys.filter((k) => k !== key))];
    const byKey = new Map((await repo.wordsByKeys(await lang(), others)).map((w) => [w.key, w]));
    const infos = keys.map((k) => (k === key ? null : (byKey.get(k) ?? null)));
    const cards = await nativeCards(infos);
    entry.senseCards = senses.map((gloss, n) =>
      keys[n] === key
        ? { gloss, key, state: info?.state ?? "unknown", anki: wordAnki }
        : {
            gloss,
            key: keys[n]!,
            state: infos[n]?.state ?? "unknown",
            anki: cards[n]!,
          },
    );
  }

  /**
   * Met while reading: each other meaning of a word with two or more that a sentence read says
   * reliably (its English, matched with `senseInSentence`), listed under its word,
   * with the sentence it was met in. A meaning that is the word's main one (its card's, else the
   * dictionary's first), or that already has a state or card, is not listed. The English comes
   * only for a word with two or more meanings.
   */
  async function metMeanings(
    met: ReadonlyMap<string, MetToken[]>,
    infos: ReadonlyMap<string, WordInfo>,
    dict: Dictionary,
  ): Promise<Map<string, WordInfo[]>> {
    const found = new Map<string, { word: string; sense: string; article?: string; at: Spot }>();
    const spans = new Map<ReadingView, Map<number, [number, number]>>();
    // The starter list's own English for a word is its card's meaning, held or not yet.
    const starter =
      met.size && deps.starterWords
        ? new Map((await deps.starterWords()).map((w) => [starterKey(w), w]))
        : undefined;
    for (const [word, tokens] of met) {
      const info = infos.get(word) ?? null;
      // A word the learner ignores has no meanings to decide either.
      if (info?.state === "ignored") continue;
      for (const { lemma, v, i } of tokens) {
        const t = v.tokens[i]!;
        // A possessive, a name or a diminutive is not one of the dictionary's meanings.
        const grammar = contextGloss(t, v.tokens);
        if (grammar.notTheCard) continue;
        const { glosses: senses } = composeGlosses(null, dict[lemma], t.pos);
        if (senses.length < 2) continue;
        const english = grammar.fixed ?? (await englishAt(v, i));
        const sense = english ? senseInSentence(english, senses) : null;
        if (!sense) continue;
        const key = meaningKey(word, sense);
        if (mainKeys(word, info, senses, starter?.get(word)).has(key)) continue;
        // A meaning with no letters in its slug has no key of its own.
        if (key === word || found.has(key)) continue;
        const sp = spans.get(v) ?? sentenceSpans(v.tokens);
        spans.set(v, sp);
        const [s0, s1] = sp.get(t.sent) ?? [t.start, t.end];
        const { article } = composeGlosses(null, dict[lemma], t.pos, key);
        found.set(key, {
          word,
          sense,
          ...(article ? { article } : {}),
          at: {
            sentence: v.text.content.slice(s0, s1),
            highlight: [t.start - s0, t.end - s0],
          },
        });
      }
    }
    const byKey = new Map(
      (await repo.wordsByKeys(await lang(), [...found.keys()])).map((w) => [w.key, w]),
    );
    const out = new Map<string, WordInfo[]>();
    for (const [key, m] of found) {
      const info = byKey.get(key);
      // The same rule as for words: not studied, known or ignored.
      if (info && (info.noteIds.length > 0 || info.state === "ignored" || info.state === "known"))
        continue;
      const row: WordInfo = {
        ...(info ?? {
          key,
          state: "unknown",
          pKnown: 0,
          source: "app",
          decks: [],
          lookups: 0,
          noteIds: [],
        }),
        gloss: m.sense,
        sentence: m.at.sentence,
        sentenceHighlight: m.at.highlight,
        ...(m.article ? { article: m.article } : {}),
      };
      out.set(m.word, [...(out.get(m.word) ?? []), row]);
    }
    return out;
  }

  const pairedEnglishOf = new WeakMap<ReadingView, Map<number, string | undefined>>();

  /** A word's English in its sentence for its meaning: the text's extras, or a story's pairs. */
  async function englishAt(v: ReadingView, i: number): Promise<string | undefined> {
    const stored = v.english?.get(i);
    if (stored) return stored;
    if (!deps.pairAlign) return undefined;
    // Once per token of a view: Words opens often, and a story's pairs do not change.
    const memo = pairedEnglishOf.get(v) ?? new Map<number, string | undefined>();
    pairedEnglishOf.set(v, memo);
    if (memo.has(i)) return memo.get(i);
    const aligned = await deps.pairAlign(v.text, v.tokens, i).catch(() => undefined);
    const text = aligned?.confident ? aligned.text : undefined;
    memo.set(i, text);
    return text;
  }

  /** The learner has this word: with a card, as a meaning's card, or with a state of its own. */
  async function isOwn(l: string, key: string): Promise<boolean> {
    if ((await repo.word(l, key))?.noteIds.length) return true;
    const state = (await learner.model()).get(key)?.state ?? "unknown";
    return state !== "unknown" && state !== "seen";
  }

  const serverThere = async (l: NlpLang, form: string): Promise<boolean> => {
    try {
      await (await deps.nlp()).analyzeText(l, [form]);
      return true;
    } catch {
      return false;
    }
  };

  async function inspectWord(key: string): Promise<InspectorEntry> {
    const info = await listedWord(await repo.word(await lang(), key));
    // A meaning key (`bank~bench`): the word's dictionary, the meaning's own card.
    const word = splitMeaningKey(key).lemma;
    const [dict, ankiState] = await Promise.all([dictionary.dictionaryFor([word]), liveAnki(info)]);
    const own = entryOfMeaning(key, dict[word]) ?? dict[word]?.[0];
    const pos = info?.article ? "NOUN" : (own?.pos ?? "");
    const { glosses, article } = composeGlosses(info, dict[word], pos, key);
    const senses = composeGlosses(null, dict[word], pos).glosses;
    const sentence = info?.sentence ?? "";
    const at = sentence.toLocaleLowerCase().indexOf(word.toLocaleLowerCase());
    const entry: InspectorEntry = {
      textId: "",
      tokenIndex: -1,
      surface: word,
      lemma: word,
      key,
      label: "new",
      state: info?.state ?? "unknown",
      pKnown: info?.pKnown ?? 0,
      pos,
      glosses,
      decks: info?.decks ?? [],
      inAnki: info?.source === "anki" || info?.addedNoteId !== undefined,
      anki: ankiState,
      sentence,
      sentenceHighlight: at >= 0 ? [at, at + word.length] : [0, 0],
    };
    if (word !== key && info?.gloss) entry.meaning = { gloss: info.gloss, wordKey: word };
    if (word === key && !info?.noteIds.length) await addStudiedMeanings(entry);
    // The rows belong to the word: opened as a meaning, its card is looked up there.
    await addSenseCards(
      entry,
      word === key ? { key, info, anki: ankiState } : { key: word },
      senses,
    );
    if (article) entry.article = article;
    if (info?.appLearning) entry.appLearning = true;
    if (info?.sentenceTranslation) entry.sentenceTranslation = info.sentenceTranslation;
    const study = studyGloss(entry, info);
    if (study) entry.studyGloss = study;
    return entry;
  }

  /**
   * A word without a dictionary meaning (none, or only a guess from its parts) also gets the
   * English it became in the translation of its sentence. A confident alignment ranks above a
   * compound guess (it becomes the first meaning); below a derivation it is a second line. A
   * less confident one is used only when there is nothing else.
   */
  async function addSentenceMeaning(
    entry: InspectorEntry,
    guess: "derivation" | "compound" | undefined,
    known?: AlignedMeaning | null,
  ): Promise<void> {
    if ((entry.glosses.length > 0 && !guess) || !entry.sentence) return;
    const [start, end] = entry.sentenceHighlight;
    const word = { sentence: entry.sentence, start, end };
    const aligned = known ?? (await dictionary.alignWords([word])).get(dictionary.alignKey(word));
    if (!aligned) return;
    const first = entry.glosses[0];
    if (first === undefined) {
      entry.glosses = [aligned.text];
      entry.glossNote = IN_SENTENCE;
    } else if (aligned.confident && !sameMeaning(aligned.text, first)) {
      if (guess === "compound") {
        entry.glosses = [aligned.text, ...entry.glosses];
        entry.glossNote = IN_SENTENCE;
      } else {
        entry.sentenceGloss = aligned.text;
      }
    }
  }

  async function addToAnki(entry: InspectorEntry, opts?: AddOptions) {
    const { noteId, deck } = await addWord(anki, record, await addRequest(entry, opts));
    learner.changed();
    return { noteId, deck };
  }

  /** The cards as they are now, for an Undo that may come long after. */
  async function written(l: string, cardIds: number[], withNote = false): Promise<WrittenCard[]> {
    const views = await Promise.all(cardIds.map((id) => repo.nativeCard(l, id)));
    return views.flatMap((v) =>
      v
        ? [
            {
              cardId: v.card.id,
              schedule: v.card.schedule ?? null,
              suspended: !!v.card.suspended,
              position: v.card.position,
              ...(v.again !== undefined ? { again: v.again } : {}),
              ...(withNote ? { note: JSON.stringify(v.note) } : {}),
            },
          ]
        : [],
    );
  }
  const cardsOfNote = async (l: string, noteId: number) =>
    (await repo.nativeNoteStatus(l, [noteId], Date.now())).flatMap((n) =>
      n.cards.map((c) => c.cardId),
    );
  /**
   * Whether an answer, a sync or another page changed these cards since. New FSRS parameters
   * change only a card's memory, which is no change of the learner's.
   */
  async function changedSince(l: string, after: WrittenCard[]): Promise<boolean> {
    const now = await written(
      l,
      after.map((c) => c.cardId),
      after.some((c) => c.note !== undefined),
    );
    const facts = (c: WrittenCard) => [
      c.cardId,
      c.suspended,
      c.position,
      c.again,
      c.note,
      c.schedule && [c.schedule.due, c.schedule.lastReview, c.schedule.reps, c.schedule.lapses],
    ];
    return JSON.stringify(now.map(facts)) !== JSON.stringify(after.map(facts));
  }

  /** For the other devices: an Undo leaves a card alone that one of them changed meanwhile. */
  const wasOf = ({ cardId, schedule, suspended, position }: WrittenCard) => ({
    cardId,
    schedule,
    suspended,
    position,
  });

  async function removeWord(noteId: number, after?: WrittenCard[]): Promise<boolean> {
    const l = await lang();
    if (after && (await changedSince(l, after))) return false;
    const merged = (await repo.nativeMerged(l)).notes.get(noteId) ?? [];
    await removeNativeWord(record, {
      lang: l,
      noteId,
      merged,
      ...(after ? { was: after.map(wasOf) } : {}),
    });
    learner.changed();
    return true;
  }

  /** The first card of each known word. */
  async function knownFirstCards(): Promise<(number | null)[]> {
    const l = await lang();
    const [all, moved] = await Promise.all([repo.words(l), repo.nativeWordsNow(l)]);
    return knownLemmaCards(all.filter((w) => !moved.has(w.key)));
  }

  async function saveKnown(
    kept: Kept,
    word: InspectorEntry | string,
    opts?: AddOptions,
  ): Promise<{ addedToDeck?: string; undo?: KnownUndo }> {
    const entry = typeof word === "string" ? await services.inspectWord(word) : word;
    // Marked meanwhile. A second mark would lose the time of the first with its Undo.
    if (typeof word === "string" && entry.anki.native && entry.anki.knownByYou) return {};
    if (entry.anki.status === "unavailable") {
      throw new Error(entry.anki.detail ?? "Anki is not reachable");
    }
    const isNative = await native();
    // Anki is another app: what was asked of it is not asked again.
    if (!isNative) kept.done();
    const l = await lang();
    // Native mode keeps the cards' state as it was, so Undo can put it back.
    const before = isNative
      ? await Promise.all(entry.anki.cardIds.map((id) => repo.nativeCard(l, id)))
      : [];
    const mergedCards = isNative ? (await repo.nativeMerged(l)).cards : null;
    const last: typeof record = (e) => {
      const saving = repo.append(e, kept.press);
      kept.done();
      return saving;
    };
    const { addedToDeck, addedNoteId } = await markKnown(
      isNative,
      anki,
      last,
      {
        lang: l,
        key: entry.key,
        noteIds: entry.anki.noteIds,
        cardIds: entry.anki.cardIds,
        add: await addRequest(entry, opts),
        schedules: new Map(
          before.flatMap((v) => (v?.card.schedule ? [[v.card.id, v.card.schedule]] : [])),
        ),
      },
      kept.press?.at,
    );
    learner.changed();
    const cards = before.flatMap((v) =>
      v
        ? [
            {
              cardId: v.card.id,
              schedule: v.card.schedule ?? null,
              suspended: !!v.card.suspended,
              ...mergedField(mergedCards?.get(v.card.id)),
            },
          ]
        : [],
    );
    const undo: KnownUndo | undefined = !isNative
      ? undefined
      : addedNoteId !== undefined
        ? { noteId: addedNoteId }
        : cards.length
          ? { cards }
          : undefined;
    if (!undo) return addedToDeck ? { addedToDeck } : {};
    const after =
      "noteId" in undo
        ? await written(l, await cardsOfNote(l, undo.noteId), true)
        : await written(l, entry.anki.cardIds);
    return { ...(addedToDeck ? { addedToDeck } : {}), undo: { ...undo, after } };
  }

  const services: Pick<
    AppServices,
    | "inspect"
    | "inspectWord"
    | "inspectForm"
    | "textWords"
    | "textSentenceTranslations"
    | "wordsToDecide"
    | "addToAnki"
    | "removeWord"
    | "learnNext"
    | "undoLearnNext"
    | "markKnown"
    | "keepKnown"
    | "undoKnown"
    | "resetWordState"
    | "relearnWord"
    | "setWordState"
    | "syncAnki"
    | "learnerSummary"
    | "words"
    | "dueWords"
    | "nextReviews"
    | "activity"
    | "knownOverTime"
    | "activityWeeks"
    | "addedOverTime"
    | "suggestedWords"
    | "addSuggestedToAnki"
    | "dismissSuggestion"
  > = {
    async inspect(textId: string, tokenIndex: number): Promise<InspectorEntry> {
      const v = await texts.view(textId);
      if (!v) throw new Error("Text not found");
      const clicked = v.tokens[tokenIndex];
      if (!clicked) throw new Error("This word is no longer in the text.");
      // A detached particle ("op" in "Ik bel je op") stands for its verb.
      const t = clicked.particle_of !== null ? (v.tokens[clicked.particle_of] ?? clicked) : clicked;
      const l = await lang();
      const m = await learner.model();
      const key = tokenKey(t, m, splitVerbs(v.tokens).has(t.i));
      const info = await repo.word(l, key);
      const planned = v.plans.flatMap((p) => p.tokens).find((p) => p.i === t.i);
      const [dict, ankiState] = await Promise.all([
        dictionary.dictionaryFor([t.lemma]),
        liveAnki(info),
      ]);
      const entry = describeWord(v, t, sentenceSpans(v.tokens), {
        key,
        info,
        label: planned?.label ?? "new",
        dict,
        anki: ankiState,
      });
      // Its meaning in this sentence (contextGloss.ts): the grammar fixes a possessive ("zijn
      // hond" is "his"), a name or a diminutive is its own word, and for the rest the sentence's
      // translation picks among the meanings or gives its own.
      // A bundled story has its own English for each sentence: no server needed for it.
      const storyEnglish = deps.storyLines
        ? (await deps.storyLines(v.text, v.tokens)).get(t.sent)
        : undefined;
      const storyAligned = await deps.pairAlign?.(v.text, v.tokens, t.i, true);
      // A separable verb: the verb alone ("gives") does not tell its meaning, only its pair.
      const separable = hasDetachedParticle(v.tokens, t);
      const here = contextGloss(t, v.tokens);
      // The English this sentence gives the word, for its meaning.
      let hereText: string | null = null;
      if (here.fixed) {
        entry.glosses = [here.fixed, ...entry.glosses.filter((g) => g !== here.fixed)];
        entry.glossNote = IN_SENTENCE;
        // The same word as its card: this meaning can be one of the dictionary's.
        if (!here.notTheCard) hereText = here.fixed;
      } else if (here.notTheCard && here.lemma) {
        const own = await dictionary.dictionaryFor([here.lemma]);
        // Its own meanings, or none (then the sentence's translation gives it below).
        entry.glosses = composeGlosses(null, own[here.lemma], t.pos).glosses;
        delete entry.glossNote;
      } else if (entry.glosses.length && entry.sentence) {
        const [start, end] = entry.sentenceHighlight;
        const w = { sentence: entry.sentence, start, end };
        // A pair that is no meaning leaves the word's own: the server reads another translation
        // than the one shown here.
        const aligned =
          storyAligned === undefined
            ? (await dictionary.alignWords([w])).get(dictionary.alignKey(w))
            : storyAligned;
        const translation =
          storyEnglish ??
          (await dictionary.translateSentences([entry.sentence])).get(entry.sentence);
        const chosen = meaningInSentence({
          pos: t.pos,
          usual: entry.glosses[0],
          meanings: entry.glosses,
          aligned,
          translation,
          separable,
        });
        const told = aligned?.confident && (!separable || storyAligned);
        hereText = chosen?.text ?? (told ? aligned.text : null);
        if (chosen) {
          entry.glosses = [chosen.text, ...entry.glosses.filter((g) => g !== chosen.text)];
          if (chosen.inSentence) entry.glossNote = IN_SENTENCE;
          else delete entry.glossNote;
        }
        const whole = separable
          ? separableInSentence({ meanings: entry.glosses, aligned: storyAligned, translation })
          : null;
        if (whole) entry.sentenceGloss = whole;
      }
      await addSentenceMeaning(
        entry,
        here.fixed ? undefined : composeGlosses(info, dict[t.lemma], t.pos).guess,
        storyAligned,
      );
      const tr =
        storyEnglish ?? (await dictionary.translateSentences([entry.sentence])).get(entry.sentence);
      if (tr) entry.sentenceTranslation = tr;
      // The dictionary's own meanings (not the card's text, which may hold two), and the one this
      // sentence uses. With your own cards, that meaning gets a card of its own
      // when the word has none yet, or when the word's card is for another meaning. The word's
      // card never changes its meaning: when its English says the sentence's, studying it here is
      // studying that card. A card with no English counts as the sentence's meaning.
      const senses = composeGlosses(null, dict[t.lemma], t.pos).glosses;
      const senseHere = hereText && senses.length >= 2 ? senseInSentence(hereText, senses) : null;
      const noCard =
        !info || (!info.noteIds.length && (info.state === "unknown" || info.state === "seen"));
      const otherCard =
        !!info?.noteIds.length && !!info.gloss && !senseInSentence(hereText ?? "", [info.gloss]);
      const mk = senseHere ? meaningKey(key, senseHere) : key;
      if (senseHere && mk !== key && (noCard || otherCard) && (await native())) {
        // The meaning's own card when it has one (a starter word's second meaning, or one
        // studied before), else none yet: Study adds it.
        const mInfo = await repo.word(l, mk);
        entry.meaning = { gloss: senseHere, wordKey: key };
        entry.senseHere = senseHere;
        entry.key = mk;
        const { article } = composeGlosses(null, dict[t.lemma], t.pos, mk);
        delete entry.article;
        if (article) entry.article = article;
        entry.state = mInfo?.state ?? "unknown";
        entry.pKnown = mInfo?.pKnown ?? 0;
        entry.decks = mInfo?.decks ?? [];
        entry.inAnki = mInfo?.addedNoteId !== undefined;
        entry.anki = await liveAnki(mInfo);
      } else if (!info?.noteIds.length) await addStudiedMeanings(entry);
      await addSenseCards(entry, { key, info, anki: ankiState }, senses);
      const study = studyGloss(entry, info);
      if (study) entry.studyGloss = study;
      return entry;
    },

    inspectWord,

    async inspectForm(form, sentence, word): Promise<InspectorEntry> {
      const wanted = normalizeKey(form);
      let key = wanted;
      const l = await lang();
      let away = false;
      if (sentence) {
        try {
          const [analysis] = await (await deps.nlp()).analyzeText(l as NlpLang, [sentence]);
          const tok = analysis?.tokens.find((t) => t.is_word && normalizeKey(t.text) === wanted);
          if (tok) {
            const split = splitVerbs(analysis!.tokens).has(tok.i);
            key = tokenKey(tok, await learner.model(), split);
          }
        } catch {
          away = true;
        }
      }
      // No language server: the exercise says which word the form is of, else the dictionary on the
      // device, unless the form is a word of the learner's own.
      if (away && word) key = word;
      else if ((away || !sentence) && !(await isOwn(l, wanted))) {
        const base = await dictionary.baseHere(wanted, sentence);
        if (base && (away || !(await serverThere(l as NlpLang, form)))) key = base;
      }
      const entry = await inspectWord(key);
      if (!sentence) return { ...entry, surface: form };
      const at = sentence.toLocaleLowerCase().indexOf(form.toLocaleLowerCase());
      // The Anki example's translation does not belong to this sentence.
      const rest = { ...entry };
      delete rest.sentenceTranslation;
      return {
        ...rest,
        surface: form,
        sentence,
        sentenceHighlight: at >= 0 ? [at, at + form.length] : [0, 0],
      };
    },

    async textWords(textId, opts = {}): Promise<TextWordItem[]> {
      const v = await texts.view(textId);
      if (!v) throw new Error("Text not found");
      const l = await lang();
      const picked = pickTextWords(v, new Set(await repo.lookedUpKeys(l, textId)));
      if (picked.length === 0) return [];
      // One read of the picked words only, one dictionary request, one Anki request.
      const infoByKey = new Map(
        (await withArticles(await repo.wordsByKeys(l, [...new Set(picked.map((c) => c.key))]))).map(
          (w) => [w.key, w],
        ),
      );
      const labelAt = new Map(v.plans.flatMap((p) => p.tokens).map((p) => [p.i, p.label]));
      const chosen = picked.map((c) => ({ ...c, t: v.tokens[c.tokenIndex]! }));
      const infos = chosen.map((c) => infoByKey.get(c.key) ?? null);
      const dict = await dictionary.dictionaryFor([...new Set(chosen.map((c) => c.t.lemma))]);
      const ankis = await liveAnkiBatch(infos);
      const spans = sentenceSpans(v.tokens);
      const below = await deps.belowLevel?.();
      const rows = chosen.map((c, n) => {
        const key = c.key;
        const entry = describeWord(v, c.t, spans, {
          key,
          info: infos[n] ?? null,
          label: labelAt.get(c.tokenIndex) ?? "new",
          dict,
          anki: ankis[n]!,
        });
        return {
          key,
          lemma: entry.lemma,
          ...(entry.article ? { article: entry.article } : {}),
          pos: entry.pos,
          glosses: entry.glosses,
          sentence: entry.sentence,
          sentenceHighlight: entry.sentenceHighlight,
          ...particlePlace(v.tokens, c.tokenIndex, entry.sentenceHighlight),
          tokenIndex: entry.tokenIndex,
          source: c.source,
          ...(below?.has(key) ? { belowLevel: true as const } : {}),
          entry,
        };
      });
      // The rows first, the English after: the screen asks for it separately.
      if (opts.translate === false) return rows;
      // One translation request for all row sentences.
      const translations = await dictionary.translateSentences(rows.map((r) => r.sentence));
      for (const r of rows) {
        const tr = translations.get(r.sentence);
        if (tr) r.entry.sentenceTranslation = tr;
      }
      return rows;
    },

    async textSentenceTranslations(sentences) {
      return Object.fromEntries(await dictionary.translateSentences(sentences));
    },

    async wordsToDecide({ limit, countOnly } = {}) {
      const l = await lang();
      const list = (await repo.listTexts())
        .filter((t) => t.analyzed)
        .sort((a, b) => b.createdAt - a.createdAt);
      const keys = new Set<string>();
      // Where each word was first met: its meaning there, when the dictionary has none.
      const metAt = new Map<string, { textId: string; tokenIndex: number }>();
      const views = await texts.views(list);
      // Native cards: where each new word was read with an English that may name a meaning.
      const withMeanings = await native();
      const met = new Map<string, MetToken[]>();
      for (const v of views) {
        if (!v) continue;
        const picked = pickTextWords(v, new Set());
        for (const w of picked) {
          keys.add(w.key);
          if (!metAt.has(w.key)) metAt.set(w.key, { textId: v.text.id, tokenIndex: w.tokenIndex });
        }
        // Every word read, held or known too: its other meanings are met all the same.
        if (withMeanings) addMetTokens(met, v);
      }
      const infos = new Map(
        (await withArticles(await repo.wordsByKeys(l, [...new Set([...keys, ...met.keys()])]))).map(
          (w) => [w.key, w],
        ),
      );
      const open = [...keys]
        .filter((k) => {
          const i = infos.get(k);
          return !i || (i.noteIds.length === 0 && i.state !== "ignored" && i.state !== "known");
        })
        .slice(0, limit);
      // A count needs the rows, not the meanings of the words (but the meaning rows, below).
      const dict = countOnly ? {} : await dictionary.dictionaryFor(open);
      // The meaning rows: the device's own dictionary, once per lemma (never the server).
      const senseDict = withMeanings
        ? await dictionary.dictionaryOnDevice([
            ...new Set([...met.values()].flatMap((o) => o.map((m) => m.lemma))),
          ])
        : {};
      const composed = new Map(
        open.map((key) => [key, composeGlosses(infos.get(key) ?? null, dict[key], "", key)]),
      );
      // Compounds and small forms (vriendinnetje, woonwijk) have no entry of their own: the
      // English they became in their sentence, as the word card shows it.
      const inSentence = new Map<string, string>();
      if (!countOnly) {
        const byText = new Map<string, { key: string; tokenIndex: number }[]>();
        for (const key of open) {
          const at = metAt.get(key);
          if (composed.get(key)?.glosses[0] || !at) continue;
          byText.set(at.textId, [
            ...(byText.get(at.textId) ?? []),
            { key, tokenIndex: at.tokenIndex },
          ]);
        }
        for (const [textId, words] of byText) {
          const found = await texts.services
            .glosses(
              textId,
              words.map((w) => w.tokenIndex),
            )
            .catch(() => ({}) as Record<number, { text: string }>);
          for (const w of words) {
            const g = found[w.tokenIndex]?.text;
            if (g) inSentence.set(w.key, g);
          }
        }
      }
      const meaningRows = withMeanings ? await metMeanings(met, infos, senseDict) : new Map();
      const rows = open.map((key): WordInfo => {
        const info = infos.get(key) ?? null;
        const { glosses: dictGlosses, article } = composed.get(key)!;
        const here = inSentence.get(key);
        const glosses = dictGlosses[0] ? dictGlosses : here ? [here] : [];
        return {
          ...(info ?? {
            key,
            state: "unknown",
            pKnown: 0,
            source: "app",
            decks: [],
            lookups: 0,
            noteIds: [],
          }),
          ...(glosses[0] ? { gloss: glosses[0] } : {}),
          ...(article ? { article } : {}),
        };
      });
      // A word's other meanings follow it; one whose word is not listed (it has a card) comes last.
      const out = rows.flatMap((r) => [r, ...(meaningRows.get(r.key) ?? [])]);
      const listed = new Set(rows.map((r) => r.key));
      // A held or known word is not listed, but a meaning of it read is, on its own.
      for (const [key, list] of meaningRows) if (!listed.has(key)) out.push(...list);
      return out;
    },

    addToAnki,
    removeWord,

    async learnNext(entry: InspectorEntry): Promise<{ deck: string; undo?: LearnUndo }> {
      const noteId = entry.anki.noteIds[0];
      if (noteId === undefined) {
        throw new Error(
          (await native()) ? "This word has no card yet" : "This word has no card in Anki",
        );
      }
      const isNative = await native();
      const l = await lang();
      const { cardIds } = entry.anki;
      const before = isNative ? await written(l, cardIds) : [];
      await studyFirst(isNative, anki, record, {
        lang: l,
        key: entry.key,
        noteId,
        cardIds,
      });
      learner.changed();
      const deck = entry.anki.deck ?? "";
      if (!isNative) return { deck };
      const cards = before.map(({ cardId, position, suspended }) => ({
        cardId,
        position,
        suspended,
      }));
      return { deck, undo: { cards, after: await written(l, cardIds, true) } };
    },

    async undoLearnNext(undo: LearnUndo): Promise<boolean> {
      const l = await lang();
      // By the cards alone: a text that was edited since does not keep them in front.
      const after = undo.after.map((c) => ({
        ...wasOf(c),
        ...(c.again !== undefined ? { again: c.again } : {}),
      }));
      if (await changedSince(l, after)) return false;
      await record({
        type: "NativeCardsChanged",
        lang: l,
        // "undo" would take away an "I know it" that another device gave meanwhile.
        reason: "first",
        changes: undo.cards.map(({ cardId, position, suspended }) => {
          const was = undo.after.find((c) => c.cardId === cardId);
          return {
            cardId,
            position,
            ...(suspended ? { suspended } : {}),
            ...(was ? { was: wasOf(was) } : {}),
          };
        }),
      });
      learner.changed();
      return true;
    },

    markKnown: (entry: InspectorEntry, opts?: AddOptions) => services.keepKnown!(entry, opts)(),

    keepKnown: (word: InspectorEntry | string, opts?: AddOptions) =>
      (deps.asked ?? keepsNothing).hold("known", opts ? [word, opts] : [word], (kept) =>
        saveKnown(kept, word, opts),
      ),

    async undoKnown(undo: KnownUndo, opts?: { unlessChanged?: boolean }): Promise<boolean> {
      const l = await lang();
      const changed = !!undo.after && (await changedSince(l, undo.after));
      if (opts?.unlessChanged && changed) return false;
      // Pressed on a word card after a change on this device, it puts back everything.
      const was = changed ? undefined : undo.after?.map(wasOf);
      if ("noteId" in undo)
        await removeNativeWord(record, {
          lang: l,
          noteId: undo.noteId,
          ...(was ? { was } : {}),
        });
      else
        await record({
          type: "NativeCardsChanged",
          lang: l,
          reason: "undo",
          changes: undo.cards.map((c) => ({
            cardId: c.cardId,
            schedule: c.schedule,
            suspended: c.suspended,
            ...mergedField(c.merged),
            ...(was ? { was: was.find((w) => w.cardId === c.cardId)! } : {}),
          })),
        });
      learner.changed();
      return true;
    },

    async resetWordState(key: string): Promise<void> {
      await resetToAnkiState(record, await lang(), key);
      learner.changed();
    },

    async relearnWord(entry: InspectorEntry): Promise<void> {
      if (!(await native())) throw new Error("In Anki mode, change the card in Anki.");
      const l = await lang();
      const merged = (await repo.nativeMerged(l)).cards;
      if (entry.anki.cardIds.length)
        await record({
          type: "NativeCardsChanged",
          lang: l,
          reason: "undo",
          again: true,
          // null: the card is new again.
          changes: entry.anki.cardIds.map((cardId) => ({
            cardId,
            schedule: null,
            suspended: false,
            ...mergedField(merged.get(cardId)),
          })),
        });
      await resetToAnkiState(record, l, entry.key);
      learner.changed();
    },

    async setWordState(key: string, state: WordState): Promise<void> {
      await setAppWordState(record, await lang(), key, state);
      learner.changed();
    },

    async syncAnki(onProgress?: (msg: string) => void): Promise<LearnerSummary> {
      if (await native()) {
        throw new Error("Vuurtoren holds your cards, so there is nothing to read from Anki.");
      }
      const l = await lang();
      // The confirmed sources of the language profile, plus destination and course decks.
      const snap = await deps.ankiSnapshot(onProgress);
      await repo.append({
        type: "AnkiSnapshotImported",
        lang: l,
        entries: snap.entries,
        sources: snap.sources.map((s) => s.deck),
      });
      deps.synced();
      return learner.summary();
    },

    learnerSummary: learner.summary,

    async words(opts = {}) {
      const l = await lang();
      // A merged word is one row, under the name that stayed.
      const moved = await repo.nativeWordsNow(l);
      if (!opts.keys) {
        if (!moved.size) return withArticles(await repo.words(l, opts));
        const { limit, offset = 0, ...q } = opts;
        const all = (await repo.words(l, q)).filter((w) => !moved.has(w.key));
        return withArticles(all.slice(offset, limit === undefined ? undefined : offset + limit));
      }
      // Read only these words, not the whole table (Words' level progress asked for ~5,000 starter
      // keys this way), then the same filters as `repo.words`.
      const { keys, limit, offset = 0, state, query } = opts;
      const prefix = query?.toLowerCase();
      const wanted = new Set(keys);
      /** The words that stayed, with the names that ask for them. */
      const asked = new Map<string, Set<string>>();
      for (const [from, to] of moved) {
        const word = opts.withMeanings ? splitMeaningKey(from).lemma : from;
        const name = wanted.has(from) ? from : word;
        if (wanted.has(name) && name !== to) asked.set(to, (asked.get(to) ?? new Set()).add(name));
      }
      const read = moved.size ? [...new Set([...keys, ...asked.keys()])] : keys;
      const found = await repo.wordsByKeys(l, read);
      if (opts.withMeanings) {
        const have = new Set(found.map((w) => w.key));
        found.push(...(await repo.meaningWords(l, keys)).filter((w) => !have.has(w.key)));
      }
      const rows = found
        .filter(
          (w) =>
            !moved.has(w.key) &&
            (!state || w.state === state) &&
            (!prefix || w.key.toLowerCase().startsWith(prefix)),
        )
        .map((w) => (asked.has(w.key) ? { ...w, asked: [...asked.get(w.key)!] } : w));
      return withArticles(rows.slice(offset, limit === undefined ? undefined : offset + limit));
    },

    async dueWords(opts = {}) {
      if (!(await native())) return [];
      const l = await lang();
      // The cards Due today counts, so the folder and the box agree.
      const due = (await deps.todayWords()).slice(0, opts.limit ?? 200);
      if (due.length === 0) return [];
      const when = new Map(due.map((d) => [d.key, d.due]));
      // Only the due words, not every word filtered after (9,860 rows → 400, the same loader with a
      // key filter, so the rows are the same).
      const infos = await withArticles(await repo.wordsByKeys(l, [...when.keys()]));
      return infos
        .map((w) => ({ ...w, due: when.get(w.key)! }))
        .sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
    },

    async nextReviews() {
      if (!(await native())) return {};
      const l = await lang();
      // Every started card: due within ten years, the earliest per word.
      const all = await repo.nativeDueKeys(l, Date.now() + 10 * 365 * 86_400_000, 1_000_000);
      return Object.fromEntries(all.map((d) => [d.key, d.due]));
    },

    async activity(days = 7) {
      const now = Date.now();
      return groupActivity(await repo.activity(activitySince(now, days)), now, days);
    },

    async knownOverTime(weeks = 12) {
      return knownByWeek(await knownFirstCards(), Date.now(), weeks);
    },

    async activityWeeks(weeks = CHART_WEEKS) {
      const now = Date.now();
      const days = weeks * 7;
      const entries = await repo.activity(activitySince(studyDayStart(now), days));
      return weeksFromMonday(groupStudyDays(entries, now, days), now, weeks);
    },

    async addedOverTime(weeks = CHART_WEEKS) {
      return addedAndKnown(await knownFirstCards(), Date.now(), weeks);
    },

    async suggestedWords() {
      return repo.suggestedWords(await lang());
    },

    async addSuggestedToAnki(key, opts) {
      const l = await lang();
      const s = (await repo.suggestedWords(l)).find((x) => x.key === key);
      if (!s) throw new Error("That suggestion is gone.");
      const entry = suggestionEntry(await inspectWord(key), s);
      // The word and the dismissal in one write: a dismissal that fails to save leaves the
      // suggestion open, and adding it again would add a second note in native mode.
      const dismissed: AppEvent = { type: "WordSuggestionDismissed", lang: l, key };
      let written = false;
      const { noteId, deck } = await addWord(
        anki,
        async (e) => {
          await repo.appendAll([e, dismissed]);
          written = true;
        },
        await addRequest(entry, opts),
      );
      // The word was there already.
      if (!written) await repo.append(dismissed);
      learner.changed();
      return { noteId, deck };
    },

    async dismissSuggestion(key) {
      await repo.append({ type: "WordSuggestionDismissed", lang: await lang(), key });
    },
  };

  return { services };
}
