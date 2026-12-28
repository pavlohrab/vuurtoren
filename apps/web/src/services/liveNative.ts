/**
 * Native mode: the review queue and answers, deck options, imports (.apkg files and the move
 * from Anki) and FSRS tuning. Cards live in the repository; the scheduler and the optimizer
 * run on this device.
 */
import {
  type AnkiConnectClient,
  type AnkiCollection,
  type CreateSqlite,
  type NativeImport,
  type OpenSqlite,
  buildNativeImport,
  NOTE_FIELDS,
  NOTE_TYPE,
  STARTER_LEVELS,
  addStarterMeanings,
  addStarterWords,
  collectionFromAnki,
  starterKeys,
  starterLevelsHeld,
  starterRevisions,
  moveToAnki,
  clipId,
  noteWithListedArticle,
  noteClipIds,
  withClipSounds,
  wordClipText,
  packageDecks,
  readAnkiPackage,
  writeAnkiPackage,
  VUURTOREN_NOTETYPE,
} from "@app/anki";
import {
  type CardRating,
  type CardSchedule,
  DEFAULT_DECK_OPTIONS,
  DEFAULT_FSRS_PARAMS,
  LEARN_AHEAD_MS,
  type Grade,
  type DayPlan,
  type DeckOptions,
  type ItemRef,
  type LanguageProfile,
  type NativeCard,
  NORMAL_WEEK,
  type AnswerDays,
  type WeekLoad,
  cardNotBefore,
  balanceAnswers,
  clozeNumbers,
  dailyLoad,
  mondayFirst,
  paramsDecay,
  parseRef,
  destinationDecks,
  formatWait,
  nextStudyDayStart,
  normalizeKey,
  previewCard,
  profileMode,
  renderTemplate,
  replayReviews,
  boldRange,
  stripHtml,
  splitMeaningKey,
  studyDayStart,
  trainingSequences,
  tuningDue,
  wordsHere,
} from "@app/core";
import {
  type AppEvent,
  type VuurtorenRepository,
  type NativeCardChange,
  type NativeCardView,
  type NativeKeyCard,
  mixIn,
  newInImport,
  takeTurn,
} from "@app/db";
import { MoveStopped } from "./errors.js";
import { firstNewCard } from "./firstNewCard.js";
import type { KeyValueStorage } from "@app/ai";
import { withoutMerged } from "./liveLearner.js";
import { foundStart, firstLevelOf, knownShares, startStop } from "./startStop.js";
import { markFoundLevel } from "./stories.js";
import type { NlpClient } from "@app/nlp-client";
import { type NearPair, englishWords, nearPairs, pairId } from "./mergeWords.js";
import { breather } from "./breathe.js";
import { createWordsIn, knownWord, madeOf } from "./wordsIn.js";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";
import { type Asked, type Kept, keepsNothing } from "./asked.js";
import { missedCheck } from "./liveToday.js";
import { SILENT_MS, type TimeLimit, timeLimit } from "./timeLimit.js";
import { checkWaits, lastAnswers } from "./todayInput.js";
import { type UnsavedCard, type WordCards, askedCard, viewOf } from "./wordCards.js";
import type { RunOptimizer } from "../native/optimizer.js";
import { MIN_TRAINING_REVIEWS } from "../native/optimize.js";
import { loadStarterRevisions, loadStarterWords, starterStamp } from "./starterWords.js";
import type {
  AnkiConversion,
  ImportSummary,
  NativeServices,
  ReviewCard,
  TuningInfo,
  TuningResult,
} from "./nativeTypes.js";

/** A review that an exercise gave a card, with what is needed to replace it. */
export interface LessonReview {
  id: string;
  cardId: number;
  at: number;
  ms: number;
  /** The card before it; none when it was new. */
  previous?: CardSchedule;
}

export interface LiveNativeDeps {
  repo: VuurtorenRepository;
  storage?: KeyValueStorage;
  /** Keeps an answer while its card is read (asked.ts). */
  asked?: Asked;
  /**
   * Today's plan and its refs not done yet (liveToday); null when there is no plan. With `part`
   * only the flashcards that Today's Continue opens: with rounds (304) those of the open round, and
   * none while its exercises come next. `more` then says that a later round has flashcards too.
   */
  plan: (opts?: {
    later?: boolean | undefined;
    part?: boolean | undefined;
  }) => Promise<{ plan: DayPlan; open: readonly ItemRef[]; more?: boolean; done?: number } | null>;
  /** The first cards of words without one (wordCards.ts); absent: such words are not asked. */
  wordCards?: WordCards;
  /** Refs of the day that this device can't ask, and the way to note them (liveToday). */
  notAsked?: {
    on: (day: number) => ReadonlySet<string>;
    note: (day: number, refs: readonly ItemRef[], asked: ReadonlySet<ItemRef>) => void;
  };
  /** The limit for a wait on the server (livePractice). */
  serverLimit?: (ms: number) => TimeLimit;
  lang: () => Promise<"nl">;
  profile: () => Promise<LanguageProfile>;
  saveProfile: (p: LanguageProfile) => Promise<void>;
  /** Saves a found start level, unless the profile has one by then. Else `saveProfile`. */
  saveFoundStart?: (p: LanguageProfile) => Promise<void>;
  anki: () => Promise<AnkiConnectClient>;
  nlp: () => Promise<NlpClient>;
  /** The learner model changed. */
  changed: () => void;
  optimizer: RunOptimizer;
  /** SQLite for reading package files. */
  sqlite: () => { open: OpenSqlite; create: CreateSqlite; dispose: () => void };
  /** A recording on this device (Settings' voice), for exports; absent: no clips. */
  audioClip?: (id: string) => Promise<Blob | null>;
  /** Where an export that a person asks for gets them, a server too; absent: `audioClip`. */
  exportClips?: (stop?: AbortSignal) => Promise<(id: string) => Promise<Blob | null>>;
  /** Saves a file with every card, before the learner's words are first merged; absent: no file. */
  saveBackup?: (bytes: Uint8Array, fileName: string) => void;
  /** How much of the usual load each weekday takes, Monday first (Settings). */
  reviewWeek?: () => Promise<readonly number[]>;
  /** English → Dutch cards on (Settings → Cards and new words). */
  reverseCards?: () => Promise<boolean>;
  now?: () => number;
}

const DAY_MS = 86_400_000;
/** Cards fetched per queue request. */
const QUEUE_LIMIT = 30;
/** Raise to run the starter revision check again on every device (its logic changed). */
const STARTER_CHECK_VERSION = 1;
/** Near matches the learner kept as two words ("Keep both"), per device. */
const KEPT_APART = "vuurtoren.merge.keptApart";
/** Days the number of cards due a day is taken over. */
const DUE_DAYS = 14;
const CHANGES_PER_EVENT = 500;
/** Target recalls the deck table offers, with the load each means. */
const LOAD_RETENTIONS = [0.8, 0.85, 0.87, 0.9, 0.92, 0.95, 0.97];
/** Texts searched for a sentence with the word (newest first). */
const OWN_TEXTS = 200;

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  webm: "audio/webm",
  flac: "audio/flac",
};

/** What each answer makes of a card. */
type Answers = Record<CardRating, CardSchedule>;
/** The answers that give days when no step is left; Again never does. */
const DAY_RATINGS = [2, 3, 4] as const;

const RATING_OF: Record<Grade, CardRating> = { again: 1, hard: 2, good: 3, easy: 4 };

/** The events of one write stand this close to the press, also when its save waited its turn. */
const WITH_ANSWER_MS = 60_000;

const stripTags = (s: string) => stripHtml(s).trim();

export function createLiveNative(deps: LiveNativeDeps) {
  const { repo } = deps;
  const now = deps.now ?? Date.now;
  /** Deck files being imported, each with where the words lived when it was opened. */
  const opened = new Map<string, { col: AnkiCollection; here: boolean }>();
  let ownIndex: { lang: string; map: Map<string, ReviewCard["ownSentence"]> } | null = null;

  async function params(lang: string): Promise<number[]> {
    return (await repo.fsrsParams(lang))?.params ?? [...DEFAULT_FSRS_PARAMS];
  }

  /** Sentences with each word from the learner's analysed texts (first found per key). */
  async function ownSentences(lang: string): Promise<Map<string, ReviewCard["ownSentence"]>> {
    if (ownIndex?.lang === lang) return ownIndex.map;
    const map = new Map<string, ReviewCard["ownSentence"]>();
    const ids = (await repo.listTexts())
      .filter((t) => t.lang === lang && t.analyzed)
      .slice(0, OWN_TEXTS)
      .map((t) => t.id);
    for (const text of await repo.getTexts(ids)) {
      const tokens = text.tokens ?? [];
      const spans = new Map<number, [number, number]>();
      for (const t of tokens) {
        const s = spans.get(t.sent);
        if (s) s[1] = t.end;
        else spans.set(t.sent, [t.start, t.end]);
      }
      for (const t of tokens) {
        const key = normalizeKey(t.lemma);
        if (map.has(key) || !/\p{L}/u.test(t.text)) continue;
        const [s0, s1] = spans.get(t.sent) ?? [t.start, t.end];
        if (s1 - s0 > 300) continue;
        map.set(key, {
          text: text.content.slice(s0, s1),
          title: text.title,
          highlight: [t.start - s0, t.end - s0],
        });
      }
    }
    ownIndex = { lang, map };
    return map;
  }

  function reviewCard(
    v: NativeCardView,
    p: number[],
    at: number,
    own: Map<string, ReviewCard["ownSentence"]>,
    media: Record<string, string>,
  ): ReviewCard {
    const { card, note, notetype } = v;
    const fields = Object.fromEntries(notetype.fields.map((f, i) => [f, note.fields[i] ?? ""]));
    const cloze = notetype.kind === "cloze";
    const tmpl = cloze ? notetype.templates[0] : notetype.templates[card.ord];
    const front = tmpl
      ? renderTemplate(tmpl.front, fields, card.ord, false)
      : { html: note.fields[0] ?? "", audio: [] };
    const back = tmpl
      ? renderTemplate(tmpl.back, fields, card.ord, true, front.html)
      : { html: note.fields.slice(1).join("<br>"), audio: [] };
    const dayEnd = nextStudyDayStart(at);
    const ctx = { options: v.options, params: p, fuzz: false };
    const preview = previewCard(card.schedule, at, ctx, dayEnd);
    // When the card comes back: the end of its next step, or the days FSRS gives. The days move
    // with the cards due, so `reviewIntervals` says them for the card on screen.
    const intervals = {} as Record<CardRating, string>;
    const returns = {} as Record<CardRating, boolean>;
    for (const r of [1, 2, 3, 4] as const) {
      const { due, state } = preview[r];
      intervals[r] = formatWait(due, at, dayEnd);
      returns[r] = state !== 2 && due < dayEnd;
    }
    // Vuurtoren lays out a vocabulary card itself when it shows the word on the front (a
    // recognition card); other templates (production cards, clozes) keep their own layout.
    const vocab = notetype.vocab;
    const wordShown =
      !!vocab &&
      !cloze &&
      (tmpl?.front.includes(`{{${vocab.word}}}`) ?? false) &&
      stripTags(fields[vocab.word] ?? "") !== "";
    const out: ReviewCard = {
      cardId: card.id,
      ...(card.schedule ? { lastReview: card.schedule.lastReview } : {}),
      deck: card.deck,
      ...(v.origin !== "vuurtoren" ? { fromAnki: true } : {}),
      isNew: !card.schedule,
      layout: wordShown
        ? "vocab"
        : cloze && clozeNumbers(note.fields).length
          ? "cloze"
          : "template",
      front: front.html,
      back: back.html,
      audioFront: front.audio,
      audioBack: back.audio,
      media,
      intervals,
      returns,
    };
    if (wordShown && vocab) {
      out.word = stripTags(fields[vocab.word] ?? "");
      if (note.article && !out.word.toLowerCase().startsWith(`${note.article} `)) {
        out.article = note.article;
      }
      if (note.gloss) out.gloss = note.gloss;
      if (note.sentence) out.sentence = note.sentence;
      const marked = boldRange(fields[vocab.sentence ?? ""] ?? "", note.sentence ?? "");
      if (marked) out.sentenceHighlight = marked;
      if (note.sentenceTranslation) out.sentenceTranslation = note.sentenceTranslation;
    }
    const sentence = note.key ? own.get(note.key) : undefined;
    if (sentence) out.ownSentence = sentence;
    return out;
  }

  /** Media names a card refers to. */
  const mediaNames = (v: NativeCardView): string[] => {
    const out: string[] = [];
    const more = [...(v.note.more?.pictures ?? []), ...(v.note.more?.audio ?? [])];
    for (const f of [
      ...v.note.fields,
      ...more,
      ...v.notetype.templates.flatMap((t) => [t.front, t.back]),
    ]) {
      for (const m of f.matchAll(/<img[^>]+src=["']?([^"'>]+)["']?/gi)) out.push(m[1]!);
      for (const m of f.matchAll(/\[sound:([^\]]+)\]/g)) out.push(m[1]!.trim());
    }
    return [...new Set(out)];
  };

  /** Unsaved cards whose word turned out to have another card: the answer went to that one. */
  const wentTo = new Map<number, number>();
  const cardOfShown = (id: number) => wentTo.get(id) ?? id;

  const optionsOf = async (lang: string, deck: string) =>
    (await repo.nativeDecks(lang, now())).find((d) => d.name === deck)?.options ??
    DEFAULT_DECK_OPTIONS;

  /** Whether a stored card is of the word that `made` was shown for, also after a merge. */
  async function isCardOf(lang: string, v: NativeCardView, made: UnsavedCard): Promise<boolean> {
    const key = made.event.notes[0]!.key!;
    return v.note.key === ((await repo.nativeWordsNow(lang)).get(key) ?? key);
  }

  /**
   * What an answer to a card that was not written yet is for: the card its word got meanwhile, from
   * another device or added by hand, or the card itself. Null when there is nothing to answer.
   */
  async function firstAnswerFor(
    lang: string,
    made: UnsavedCard,
    at: number,
  ): Promise<{ v: NativeCardView; add?: AppEvent } | null> {
    const day = studyDayStart(at);
    const held = (await repo.nativeKeyCards(lang, [made.key], day)).map((c) => c.card);
    const card = askedCard(held);
    if (card) {
      if ((card.schedule?.lastReview ?? -Infinity) >= day) return null;
      wentTo.set(made.event.cards[0]!.id, card.id);
      const v = await repo.nativeCard(lang, card.id);
      return v && { v };
    }
    // Taken out of the reviews meanwhile.
    if (held.length > 0) return null;
    // Another word can have got its id since it was shown.
    const [free = made] = (await deps.wordCards?.onFreeIds([made])) ?? [];
    const { id, deck } = free.event.cards[0]!;
    if (id !== made.event.cards[0]!.id) wentTo.set(made.event.cards[0]!.id, id);
    return { v: viewOf(free, await optionsOf(lang, deck)), add: free.event };
  }

  /** The card that an answer to a shown one would be for (`saveReview`). Writes and keeps nothing. */
  async function cardShown(lang: string, shownId: number, at: number) {
    const made = deps.wordCards?.unsaved(shownId);
    const v = await repo.nativeCard(lang, await repo.nativeCardNow(lang, cardOfShown(shownId)));
    if (!made || (v && (await isCardOf(lang, v, made)))) return v;
    const held = await repo.nativeKeyCards(lang, [made.key], studyDayStart(at));
    const card = askedCard(held.map((c) => c.card));
    if (card) return repo.nativeCard(lang, card.id);
    // Taken out of the reviews meanwhile.
    if (held.length > 0) return null;
    return viewOf(made, await optionsOf(lang, made.event.cards[0]!.deck));
  }

  /**
   * The word's other cards as they were before a missed check, by the card and the time of its
   * answer, for the Undo. After a reload they are not known, and those cards stay for tomorrow.
   */
  const movedBy = new Map<string, NativeCardChange[]>();
  const answerId = (cardId: number, at: number) => `${cardId}:${at}`;

  /** What puts these cards back, unless another device changed one of them since. */
  function backFrom(
    held: readonly NativeKeyCard[],
    moved: readonly NativeCardChange[],
  ): NativeCardChange[] {
    return moved.flatMap(({ cardId, due, memory, merged }) => {
      const card = held.find((h) => h.card.id === cardId)?.card;
      const before = card?.schedule;
      if (!card || !before) return [];
      const after = {
        ...before,
        ...(due ? { due: due.at } : {}),
        ...(memory ? { stability: memory.stability, difficulty: memory.difficulty } : {}),
      };
      const { position, suspended = false } = card;
      return [
        {
          cardId,
          schedule: before,
          ...(merged ? { merged } : {}),
          was: { cardId, schedule: after, suspended, position },
        },
      ];
    });
  }

  /**
   * Again on a word whose "I know it" still waits for its check: the mark goes, as after a miss in
   * a lesson. The answer sets the date of its own card, so only the word's other cards move.
   */
  async function checkMissed(
    lang: string,
    key: string,
    cardId: number,
    at: number,
  ): Promise<AppEvent[]> {
    const mark = (await repo.knownMarks(lang)).find((m) => m.key === key);
    const startDay = mark ? await repo.startDay(lang) : null;
    if (!mark || startDay === null) return [];
    const held = await repo.nativeKeyCards(lang, [key], studyDayStart(at));
    const answered = lastAnswers(
      await repo.practiceItems(lang, [key]),
      held.map(({ card }) => ({ ...card, key, suspended: card.suspended ?? false })),
    );
    if (!checkWaits(mark, startDay, answered)) return [];
    return (await missedCheck(repo, lang, key, at)).flatMap((e): AppEvent[] => {
      if (e.type !== "NativeCardsChanged") return [e];
      const changes = e.changes.filter((c) => c.cardId !== cardId);
      movedBy.set(answerId(cardId, at), backFrom(held, changes));
      return changes.length > 0 ? [{ ...e, changes }] : [];
    });
  }

  /**
   * The mark "I know it" that the answer at `at` took away, for its Undo. The log says it, so it is
   * there after a reload too: the word's mark was taken away with the answer, and not set since.
   */
  async function markBack(lang: string, cardId: number, at: number): Promise<AppEvent[]> {
    const id = await repo.nativeCardNow(lang, cardId);
    const key = (await repo.nativeCard(lang, id))?.note.key;
    const missed = (await repo.nativeCardReviews(lang, [id])).some(
      (r) => r.at === at && r.rating === 1,
    );
    if (!key || !missed) return [];
    const { marks } = await repo.practiceHistory(lang, { cards: [], keys: [key], since: at });
    const last = marks.filter((m) => m.key === key).at(-1);
    if (!last || last.known || last.at < at || last.at - at > WITH_ANSWER_MS) return [];
    const changes = movedBy.get(answerId(id, at)) ?? [];
    return [
      // This takes the word's mark away, so the mark comes after it.
      ...(changes.length > 0
        ? [{ type: "NativeCardsChanged", lang, reason: "undo", changes } satisfies AppEvent]
        : []),
      { type: "WordStateSet", lang, key, state: "known" },
    ];
  }

  async function saveReview(
    kept: Kept,
    shownId: number,
    rating: CardRating,
    durationMs: number,
    at: number,
    seen: number | undefined,
    made: UnsavedCard | undefined,
  ): Promise<{ reviewId: string; elsewhere?: true }> {
    const lang = await deps.lang();
    // A merge that came in while the card was open: the answer is for the card that stayed.
    let cardId = await repo.nativeCardNow(lang, cardOfShown(shownId));
    let v = await repo.nativeCard(lang, cardId);
    let add: AppEvent | undefined;
    if (made && !(v && (await isCardOf(lang, v, made)))) {
      const first = await firstAnswerFor(lang, made, at);
      if (!first) return { reviewId: "", elsewhere: true };
      ({ v, add } = first);
      cardId = v.card.id;
    }
    if (!v) throw new Error("This card no longer exists.");
    // Not for a merged card: the one that stayed has its own answers.
    if (seen !== undefined && cardId === shownId && (v.card.schedule?.lastReview ?? 0) > seen)
      return { reviewId: "", elsewhere: true };
    const prev = v.card.schedule;
    const schedule = await scheduleAfter(lang, prev, v.options, rating, at);
    const { key } = v.note;
    const missed = rating === 1 && key ? await checkMissed(lang, key, cardId, at) : [];
    const review: AppEvent = {
      type: "CardReviewed",
      lang,
      cardId,
      rating,
      at,
      durationMs: Math.max(0, Math.round(durationMs)),
      schedule,
      notBefore: nextStudyDayStart(at),
      ...(prev ? { previous: prev } : {}),
    };
    // A new card, its answer and a missed check in one write: the app may close between two.
    const saving =
      add || missed.length > 0
        ? repo
            .appendAll([...(add ? [add] : []), review, ...missed])
            .then((all) => all[add ? 1 : 0]!)
        : repo.append(review);
    kept.done();
    const stored = await saving;
    if (made) deps.wordCards?.saved(shownId);
    deps.changed();
    return { reviewId: stored.id };
  }

  /**
   * Keeps an answer from now, with the card when that is not written yet: the next start of the app
   * can then write both.
   */
  function keepAnswer(
    shownId: number,
    rating: CardRating,
    durationMs: number,
    at: number,
    given: number | undefined,
    made: UnsavedCard | undefined,
  ) {
    // It was shown without an answer.
    const seen = given ?? (made ? 0 : undefined);
    return (deps.asked ?? keepsNothing).hold(
      "review",
      [
        shownId,
        rating,
        durationMs,
        at,
        ...(seen === undefined ? [] : [seen]),
        ...(made ? [made] : []),
      ],
      (kept) => saveReview(kept, shownId, rating, durationMs, at, seen, made),
    );
  }

  const wordsIn = createWordsIn({
    repo,
    storage: deps.storage,
    nlp: deps.nlp,
    params,
    async backup() {
      if (!deps.saveBackup) return;
      try {
        const { bytes, fileName } = await packageOf([], deps.audioClip);
        // A name of its own, apart from an export of the same day.
        const name = fileName.replace("Vuurtoren-", "Vuurtoren-before-merge-");
        deps.saveBackup(bytes, name);
        return name;
      } catch (e) {
        // The log keeps every card as it was too, so the words can come in without the file.
        console.warn("No backup before the merge:", e);
      }
    },
  });

  /** Moves, merges and conversions one after the other: each starts from what the last one left. */
  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work, work);
    turn = mine.catch(() => undefined);
    return mine;
  }

  /** The .apkg of `decks`, with the recordings that `clip` gives. */
  async function packageOf(
    decks: string[],
    clip: ((id: string) => Promise<Blob | null>) | undefined,
    onProgress?: (m: string) => void,
    stop?: AbortSignal,
  ) {
    const count = countOf(onProgress);
    let done = 0;
    const lang = await deps.lang();
    const col = await repo.nativeCollection(lang, decks);
    const at = now();
    const sqlite = deps.sqlite();
    try {
      // The audio pack's clips of the word notes go along as Anki sounds.
      const types = new Map(col.notetypes.map((t) => [t.id, t]));
      const spoken = await withClipSounds(
        col.notes,
        async (id) => {
          stop?.throwIfAborted();
          const blob = await clip?.(id).catch(() => null);
          return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
        },
        (n) => {
          if (++done % 10 === 0) count(done, col.notes.length);
          const vocab = types.get(n.notetypeId)?.vocab;
          const fields = types.get(n.notetypeId)?.fields ?? [];
          const field = vocab ? fields.indexOf(vocab.word) : -1;
          if (!vocab || field < 0) return null;
          const sentenceField = vocab.sentence ? fields.indexOf(vocab.sentence) : -1;
          return {
            text: stripHtml(n.fields[field] ?? "").trim(),
            field,
            ...(sentenceField >= 0 ? { sentenceField } : {}),
          };
        },
      );
      const { bytes, summary } = await writeAnkiPackage(
        {
          ...col,
          notes: spoken.notes,
          params: await params(lang),
          media: [
            ...Object.entries(col.media).map(([name, blobId]) => ({
              name,
              bytes: async () => (await repo.getBlob(blobId))?.bytes ?? null,
            })),
            ...spoken.media,
          ],
          now: at,
        },
        sqlite.create,
      );
      const day = new Date(at).toISOString().slice(0, 10);
      const label = decks.length === 1 ? decks[0]!.replace(/::/g, "-") : "Vuurtoren";
      const fileName = `${label.replace(/[^\p{L}\p{N}._-]+/gu, "_")}-${day}.apkg`;
      stop?.throwIfAborted();
      return { bytes, fileName, summary };
    } finally {
      sqlite.dispose();
    }
  }

  /** Words changed: what is worked out from them is out of date. */
  const wordsChanged = () => {
    ownIndex = null;
    deps.changed();
  };

  const countOf = (onProgress?: (m: string) => void) => (done: number, total: number) =>
    onProgress?.(`${done.toLocaleString("en")} of ${total.toLocaleString("en")}`);

  /** For a result that says what was joined: the saved file, which it then names. */
  const tell = (lang: string): { backup?: string } => {
    const file = wordsIn.unsaid(lang);
    wordsIn.said(lang);
    return file ? { backup: file } : {};
  };

  /**
   * Words come in, all of it (S65): store what is not here yet (S66: a card that is here gets the
   * answers given in Anki since, and its hold there), make them Vuurtoren words with one card each,
   * and then, in one event, say where the route starts and that the words live here. It can stop
   * anywhere. What comes in is stored whole or not at all. Until the last event nothing shows the
   * words of someone who has them in Anki, and the next run, or in Vuurtoren the next start
   * (`finishWords`), does the rest. `here` is where the words lived when the import began: a join
   * that says Anki meanwhile is not taken back.
   */
  async function bringIn(
    lang: "nl",
    imp: NativeImport,
    here: boolean,
    onProgress?: (m: string) => void,
    stop?: () => Promise<boolean>,
  ): Promise<ImportSummary> {
    if (await stop?.()) throw new MoveStopped();
    // Cards already here are not new: count the new ones, not the file's.
    const before = (await repo.nativeStats(lang)).cards;
    const { again, kept } = await wordsIn.begin(lang, here);
    const events: AppEvent[] = await newInImport(repo, lang, imp.events);
    const answers = events.some((e) => e.type === "NativeReviewsAdded");
    if (imp.fsrsParams && !(await repo.fsrsParams(lang))) {
      // Anki's own trained parameters until Vuurtoren tunes on the history.
      events.push({ type: "FsrsParamsSet", lang, params: imp.fsrsParams, reviews: 0 });
    }
    const held = answers ? await holds(lang) : null;
    // In one write: a stop leaves all of the import here, or nothing of it.
    if (events.length) await repo.appendAll(events);
    // Before the words are joined, which can change cards too.
    const brought = await broughtBack(lang, events, held);
    const added = Math.max(0, (await repo.nativeStats(lang)).cards - before);
    const { done, merged } = await wordsIn.all(lang, {
      kept,
      onProgress: countOf(onProgress),
      last: () => settle(here ? "import" : "move", stop),
    });
    const backup = merged ? tell(lang) : {};
    wordsChanged();
    return {
      notes: imp.notes,
      cards: imp.cards,
      reviews: imp.reviews,
      vocabNotes: imp.vocabNotes,
      media: imp.media,
      skippedMedia: imp.skippedMedia,
      ...backup,
      // The cards of a run that stopped belong to this one. An import is stored whole or not at all,
      // so when this run stored something, that run had not.
      alreadyHad: again && !answers && added === 0 ? 0 : Math.max(0, imp.cards - added),
      ...brought,
      merged,
      changed: !here || answers || added > 0 || done > 0 || merged > 0,
      ...(await outcome(
        lang,
        imp.events.flatMap((e) => e.notes.map((n) => n.id)),
      )),
    };
  }

  /** Each card here, and whether it is on hold. */
  async function holds(lang: string): Promise<Map<number, boolean>> {
    const col = await repo.nativeCollection(lang, [], { reviews: false });
    return new Map(col.cards.map((c) => [c.id, c.suspended ?? false]));
  }

  /** What an import brought to the cards that were here; `held` is their hold before it. */
  async function broughtBack(
    lang: string,
    events: readonly AppEvent[],
    held: ReadonlyMap<number, boolean> | null,
  ) {
    // A change by hand in Anki (rating 0) is no review.
    const newReviews = events
      .flatMap((e) => (e.type === "NativeReviewsAdded" ? e.reviews : []))
      .filter((r) => r.rating !== 0).length;
    let onHold = 0;
    let back = 0;
    if (held)
      for (const [id, now_] of await holds(lang)) {
        const was = held.get(id);
        if (was === false && now_) onHold++;
        if (was === true && !now_) back++;
      }
    return { newReviews, onHold, back };
  }

  /** The last event of a move: where the route starts, and that the words live here. */
  async function settle(by: "move" | "import", stop?: () => Promise<boolean>): Promise<void> {
    const level = await startLevel(by);
    const profile = await deps.profile();
    // An import never moves the words: another device's profile can have come in meanwhile.
    if (by === "import" && (level === null || !wordsHere(profile))) return;
    if (await stop?.()) throw new MoveStopped();
    // Only upwards, also from an answer that was given while the words moved in.
    const found = level === null || level <= (profile.starterFrom ?? 0) ? null : level;
    if (found !== null) markFoundLevel(startStop({ starterFrom: found }));
    await deps.saveProfile({
      ...profile,
      ...(found === null ? {} : { starterFrom: found }),
      mode: "native",
    });
  }

  /** What became of these notes, and how much there is to review. */
  async function outcome(lang: string, noteIds: readonly number[]) {
    const col = await repo.nativeCollection(lang, [], { reviews: false });
    const ordinary = new Set(
      col.notes.filter((n) => n.notetypeId === VUURTOREN_NOTETYPE.id).map((n) => n.id),
    );
    const now_ = new Map(
      [...(await repo.nativeMerged(lang)).notes].flatMap(([to, from]) =>
        from.map((id): [number, number] => [id, to]),
      ),
    );
    const ids = noteIds.map((id) => now_.get(id) ?? id);
    // The cards that are past their date come today.
    const until = studyDayStart(now()) + DUE_DAYS * DAY_MS;
    const due = col.cards.filter((c) => !c.suspended && c.schedule && c.schedule.due < until);
    return {
      words: new Set(ids.filter((id) => ordinary.has(id))).size,
      other: ids.filter((id) => !ordinary.has(id)).length,
      dueADay: Math.round(due.length / DUE_DAYS),
    };
  }

  /**
   * Where the route starts for a learner who brings words (S39): the first level they do not know
   * most of. Decided once, A1 too. Before the first answer in Vuurtoren an import or a move decides
   * again, and only upwards, so the level a learner gave is never lowered. After it the route has
   * begun: a deck that comes in later leaves the start where it is.
   */
  async function startLevel(by: "read" | "move" | "import"): Promise<number | null> {
    const saved = (await deps.profile()).starterFrom;
    if (by === "read" && saved !== undefined) return null;
    const lang = await deps.lang();
    const ever = Number.MAX_SAFE_INTEGER;
    const begun =
      (await repo.answerDays(lang, ever, 1)).length > 0 ||
      (await repo.reviewedCardIds(lang, 0, ever)).length > 0;
    if (begun && saved !== undefined) return null;
    let level = 1;
    if (!begun || by !== "import") {
      // The words that move in are Vuurtoren's cards before the profile says that they live here.
      const model = withoutMerged(
        await repo.learnerModel(lang, { own: by !== "read" }),
        await repo.nativeWordsNow(lang),
      );
      level = firstLevelOf(
        foundStart({ knownShare: knownShares(await loadStarterWords(), model) }),
      );
    }
    return saved === undefined || level > saved ? level : null;
  }

  /** Words read from Anki say where the route starts, once. */
  async function saveFoundStart(): Promise<void> {
    const level = await startLevel("read");
    if (level === null) return;
    // The learner can have answered while the words were read: the answer stays.
    const profile = await deps.profile();
    if (profile.starterFrom !== undefined) return;
    markFoundLevel(startStop({ starterFrom: level }));
    await (deps.saveFoundStart ?? deps.saveProfile)({ ...profile, starterFrom: level });
  }

  async function importDeps(lang: "nl", origin: "apkg" | "anki", onProgress?: (m: string) => void) {
    let nlp: NlpClient | null = null;
    try {
      nlp = await deps.nlp();
    } catch {
      nlp = null;
    }
    return {
      lang,
      origin,
      ...(nlp
        ? {
            detect: (texts: string[]) => nlp.detect(texts),
            analyzeTerms: (terms: string[]) => nlp.analyzeTerms(lang, terms),
          }
        : {}),
      putMedia: async (name: string, bytes: Uint8Array) => {
        const type = MIME[name.split(".").pop()?.toLowerCase() ?? ""];
        if (!type || bytes.length === 0) return null;
        return repo.putBlob(bytes, type);
      },
      ...(onProgress ? { onProgress } : {}),
      breathe: breather(),
    };
  }

  function info(
    rec: Awaited<ReturnType<VuurtorenRepository["fsrsParams"]>>,
    history: number,
  ): TuningInfo {
    const out: TuningInfo = {
      tuned: !!rec && rec.reviews > 0,
      at: rec?.at ?? null,
      reviewsUsed: rec?.reviews ?? 0,
      history,
    };
    if (rec?.logLoss !== undefined) out.logLoss = rec.logLoss;
    if (rec?.rmse !== undefined) out.rmse = rec.rmse;
    if (rec?.previousLogLoss !== undefined) out.previousLogLoss = rec.previousLogLoss;
    if (rec?.previousRmse !== undefined) out.previousRmse = rec.previousRmse;
    return out;
  }

  /** Train, record the parameters and recompute every card's memory with them. */
  async function tune(onProgress?: (m: string) => void): Promise<TuningResult> {
    const lang = await deps.lang();
    const reviews = await repo.nativeReviews(lang);
    const offset = -new Date().getTimezoneOffset();
    const seqs = trainingSequences(reviews, offset);
    onProgress?.("Learning from your reviews…");
    const current = await params(lang);
    const r = await deps.optimizer(seqs, current, (done, total) =>
      onProgress?.(
        `Learning from your reviews… (${Math.round((100 * done) / Math.max(1, total))}%)`,
      ),
    );
    if (r.improved) onProgress?.("Updating your schedule…");
    // One write, because a retry does not tune again for 30 days, so the cards' memory must go in with
    // the parameters. Each memory change is applied after the parameters it names.
    await repo.appendAll([
      {
        type: "FsrsParamsSet",
        lang,
        params: r.params,
        reviews: r.reviews,
        historySize: reviews.length,
        logLoss: r.logLoss,
        rmse: r.rmse,
        previousLogLoss: r.previousLogLoss,
        previousRmse: r.previousRmse,
      },
      ...(r.improved ? await memoryEvents(lang, r.params, reviews) : []),
    ]);
    deps.changed();
    return { ...info(await repo.fsrsParams(lang), reviews.length), improved: r.improved };
  }

  /**
   * Stability and difficulty of every card with a complete history, replayed with new
   * parameters, as events for the caller to write. Due dates stay as they are. Only the memory
   * travels, tied to the card's last answer, so a card answered on another device meanwhile keeps
   * that answer.
   */
  async function memoryEvents(
    lang: string,
    p: number[],
    reviews: Awaited<ReturnType<VuurtorenRepository["nativeReviews"]>>,
  ): Promise<AppEvent[]> {
    const byCard = new Map<number, typeof reviews>();
    for (const r of reviews) byCard.set(r.cardId, [...(byCard.get(r.cardId) ?? []), r]);
    const merged = (await repo.nativeMerged(lang)).cards;
    const changes: NativeCardChange[] = [];
    for (const [cardId, list] of byCard) {
      const first = list.find((r) => r.rating !== 0);
      if (!first || first.kind !== "learn") continue;
      const v = await repo.nativeCard(lang, cardId);
      const s = v?.card.schedule;
      if (!v || !s) continue;
      // Marked "I know it" or missed in its check since the last answer. Neither is an answer, so a
      // replay would bring back the memory from before the mark. It is tuned after its next answer.
      const last = list.findLast((r) => r.rating !== 0)!;
      if (s.lastReview - last.at >= 1000) continue;
      const replayed = replayReviews(list, { options: v.options, params: p });
      if (!replayed) continue;
      changes.push({
        cardId,
        memory: {
          stability: replayed.stability,
          difficulty: replayed.difficulty,
          lastReview: s.lastReview,
        },
        ...(merged.has(cardId) ? { merged: merged.get(cardId)! } : {}),
      });
    }
    const events: AppEvent[] = [];
    for (let i = 0; i < changes.length; i += CHANGES_PER_EVENT) {
      events.push({
        type: "NativeCardsChanged",
        lang,
        reason: "memory",
        params: p,
        changes: changes.slice(i, i + CHANGES_PER_EVENT),
      });
    }
    return events;
  }

  /** What each answer makes of a card, by FSRS and the steps alone (`balanced` moves the days). */
  async function plainAnswers(
    lang: string,
    prev: CardSchedule | undefined,
    options: DeckOptions,
    at: number,
  ): Promise<Answers> {
    const ctx = { options, params: await params(lang), fuzz: false };
    return previewCard(prev, at, ctx, nextStudyDayStart(at));
  }

  /**
   * The four answers with their days within the random spread: the lightest day, away from lighter
   * weekdays, in the order of the buttons (`balanceAnswers`). The buttons and every answer take
   * their date here, so they say the same. Reads the due counts once, and only when a day can move.
   */
  async function balanced(
    lang: string,
    plain: Answers,
    prev: CardSchedule | undefined,
    { maxInterval }: DeckOptions,
    at: number,
    /** The card's schedule from the review that this one replaces. */
    replaced?: CardSchedule,
  ): Promise<Answers> {
    const planned: AnswerDays = {};
    for (const r of DAY_RATINGS) if (plain[r].state === 2) planned[r] = plain[r].scheduledDays;
    const longest = Math.max(0, ...Object.values(planned));
    if (longest < 3) return plain;
    const today = studyDayStart(at);
    const dayEnd = nextStudyDayStart(at);
    const counts = await repo.nativeDueCounts(lang, today, Math.ceil(longest * 1.3) + 5);
    // The days as they were before the replaced review.
    const move = (card: CardSchedule | undefined, by: 1 | -1) => {
      if (!card || (card.state !== 2 && card.due < dayEnd)) return;
      const d = Math.floor((card.due - today) / DAY_MS);
      if (counts[d] !== undefined) counts[d] += by;
    };
    if (replaced) {
      move(replaced, -1);
      move(prev, 1);
    }
    const saved = await deps.reviewWeek?.();
    const week = (saved?.length === 7 ? saved : NORMAL_WEEK) as WeekLoad;
    // Study days, as the scheduler counts them: the same from the look at a card to its answer.
    const elapsed = prev ? Math.max(0, Math.ceil((dayEnd - prev.lastReview) / DAY_MS) - 1) : 0;
    const days = balanceAnswers(
      planned,
      elapsed,
      maxInterval,
      (d) => counts[d] ?? 0,
      (d) => mondayFirst(new Date(today + d * DAY_MS + 12 * 3_600_000).getDay()),
      week,
    );
    const out = { ...plain };
    for (const r of DAY_RATINGS) {
      const d = days[r];
      if (d !== undefined && d !== planned[r])
        out[r] = { ...plain[r], scheduledDays: d, due: at + d * DAY_MS };
    }
    return out;
  }

  /** The card after an answer, with the date that Review's buttons say. */
  async function scheduleAfter(
    lang: string,
    prev: CardSchedule | undefined,
    options: DeckOptions,
    rating: CardRating,
    at: number,
    replaced?: CardSchedule,
  ): Promise<CardSchedule> {
    const plain = await plainAnswers(lang, prev, options, at);
    const { state, scheduledDays } = plain[rating];
    const all =
      state === 2 && scheduledDays >= 3
        ? await balanced(lang, plain, prev, options, at, replaced)
        : plain;
    return cardNotBefore(all[rating], nextStudyDayStart(at));
  }

  /** A word of the list without a card, by its ref. */
  interface Cardless {
    key: string;
    ref: ItemRef;
    isNew: boolean;
  }
  type Listed = number | Cardless;
  const isCard = (l: Listed): l is number => typeof l === "number";

  /**
   * The flashcards of today's list that are not done, each word once: the due ones and the checks in
   * their order, with the new words between them.
   */
  async function planned(lang: string, opts?: { later?: boolean; part?: boolean }) {
    const today = await deps.plan(opts);
    const day = today?.plan.day ?? studyDayStart(now());
    const refs = (today?.open ?? []).map((ref) => ({ ref, p: parseRef(ref) }));
    const words = refs.flatMap(({ p }) =>
      p.type === "n" || p.type === "x" || p.type === "k" ? [p.key] : [],
    );
    const held = new Map<string, NativeCard[]>();
    for (const { key, card } of await repo.nativeKeyCards(lang, words, day))
      held.set(key, [...(held.get(key) ?? []), card]);
    const taken = new Set<number | string>(
      refs.flatMap(({ p }) => (p.type === "c" ? [p.cardId] : [])),
    );
    const due: Listed[] = [];
    const fresh: Listed[] = [];
    /** Due words whose card was never answered. */
    const unstarted = new Set<number>();
    /** Refs that no card can do. */
    const onHold: ItemRef[] = [];
    const newKeys = new Set<string>();
    for (const { ref, p } of refs) {
      if (p.type === "c") {
        due.push(p.cardId);
        continue;
      }
      if (p.type === "g" || p.type === "s") continue;
      const isNew = p.type === "n";
      if (isNew) newKeys.add(p.key);
      const list = isNew ? fresh : due;
      const cards = held.get(p.key);
      if (!cards) {
        if (!taken.has(p.key)) list.push({ key: p.key, ref, isNew });
        taken.add(p.key);
        continue;
      }
      // Another ref has a card of this word.
      if (cards.some((c) => taken.has(c.id))) continue;
      const card = askedCard(cards);
      if (!card) onHold.push(ref);
      // A new word that was answered meanwhile is not new any more.
      else if (!isNew || !card.schedule) {
        list.push(card.id);
        taken.add(card.id);
        if (!isNew && !card.schedule) unstarted.add(card.id);
      }
    }
    return {
      day,
      order: mixIn(due, fresh),
      unstarted,
      onHold,
      newKeys,
      more: today?.more ?? false,
      done: opts?.part ? today?.done : undefined,
    };
  }
  type Planned = Awaited<ReturnType<typeof planned>>;

  /** The numbers of the queue: a word counts the same before and after its card is written. */
  function counted(
    q: { due: number; fresh: number },
    plan: Planned,
    cardless: readonly Cardless[],
  ): { due: number; fresh: number } {
    const isNew = cardless.filter((c) => c.isNew).length;
    // The database takes every card without an answer for a new word.
    const started = plan.unstarted.size;
    return {
      due: q.due + started + cardless.length - isNew,
      fresh: q.fresh - started + isNew,
    };
  }

  /** The words without a card that a card can be made for, as far as this device knows. */
  function cardlessOf({ day, order }: Planned): Cardless[] {
    if (!deps.wordCards) return [];
    const none = deps.notAsked?.on(day);
    return order.flatMap((l) => (isCard(l) || none?.has(l.ref) ? [] : [l]));
  }

  /**
   * Today's plan, the cards not answered yet and those in a step: Due today counts them, Words' Due
   * lists them. The database gives the cards of `at`.
   */
  async function todayQueue(limit: number, opts?: { later?: boolean }, at = now()) {
    const lang = await deps.lang();
    await reviseStarter(lang);
    await syncReverse(lang);
    const plan = await planned(lang, opts);
    const ids = plan.order.filter(isCard);
    const q = await repo.nativePlannedQueue(lang, at, plan.day, { ids }, limit);
    const cardless = cardlessOf(plan);
    return { lang, day: plan.day, q: { ...q, ...counted(q, plan, cardless) }, cardless };
  }

  /** Puts the unsaved cards at their place among `cards`, which has the start of `order`. */
  function withUnsaved(
    cards: readonly NativeCardView[],
    order: readonly Listed[],
    unsaved: ReadonlyMap<Listed, NativeCardView>,
  ): NativeCardView[] {
    const rank = new Map(order.map((l, i) => [unsaved.get(l)?.card.id ?? l, i]));
    const at = (v: NativeCardView) => rank.get(v.card.id);
    const out = [...cards];
    for (const v of unsaved.values()) {
      const mine = at(v)!;
      const before = out.findLastIndex((o) => (at(o) ?? Infinity) < mine);
      // The cards in a step that are ready stand first and are not on the list.
      const next = out.findIndex((o) => (at(o) ?? -1) > mine);
      out.splice(before >= 0 ? before + 1 : next >= 0 ? next : out.length, 0, v);
    }
    return out;
  }

  const services: NativeServices = {
    async reviewOverview(opts) {
      if (profileMode(await deps.profile()) !== "native")
        return { native: false, due: 0, fresh: 0 };
      const { lang, day, q } = await todayQueue(0, opts);
      const tomorrow = await repo.nativeDueTomorrow(lang, day);
      return {
        native: true,
        due: q.due,
        fresh: q.fresh,
        waiting: q.steps,
        tomorrow,
      };
    },

    async reviewQueue(extra, retries, o) {
      const pressed = o?.pressed ? now() : undefined;
      const lang = await deps.lang();
      await reviseStarter(lang);
      await syncReverse(lang);
      const list = await planned(lang, { part: o?.today ?? false });
      // Named words are a run of their own: a tile that says 10 asks 10, also while the list is open.
      const plan: Planned = extra?.ids
        ? { ...list, order: [], unstarted: new Set(), onHold: [] }
        : list;
      const at = now();
      const { day } = plan;
      const waits = plan.order.flatMap((l) => (isCard(l) ? [] : [l]));
      // A step card waits while a card that the database does not have can be shown first.
      const ask = (hold: boolean) =>
        repo.nativePlannedQueue(
          lang,
          at,
          day,
          { ids: plan.order.filter(isCard) },
          QUEUE_LIMIT,
          retries?.day === day ? retries.ids.map(cardOfShown) : undefined,
          extra?.ids ? { ...extra, ids: extra.ids.map(cardOfShown) } : extra,
          { hold, ownSteps: extra?.ids !== undefined },
        );
      const make = async () =>
        deps.wordCards?.make(
          waits.map((w) => w.key),
          { pressed },
        );
      // Without a card yet, so the database does not have them.
      const asExtra = (extra?.ids ?? []).filter((id) => deps.wordCards?.unsaved(id));
      let [q, words] = await Promise.all([
        ask(waits.length + asExtra.length > 0),
        waits.length > 0 ? make() : undefined,
      ]);
      const nothing = () => q.cards.length === 0 && asExtra.length === 0 && !words?.made.size;
      if (nothing() && words?.soon) {
        // Only the server can say what these words mean, and there is nothing else to show.
        const { soon } = words;
        await (deps.serverLimit ?? timeLimit)(SILENT_MS).wait(() => soon, false);
        words = await make();
      }
      if (nothing() && q.waiting) q = await ask(false);

      const made = waits.filter((w) => words?.made.has(w.key));
      const none = [
        ...plan.onHold,
        ...waits.flatMap((w) => (words?.without.includes(w.key) ? [w.ref] : [])),
      ];
      if (none.length > 0) deps.notAsked?.note(day, none, new Set());
      const unsaved = new Map<Listed, NativeCardView>();
      if (made.length + asExtra.length > 0) {
        const decks = new Map((await repo.nativeDecks(lang, at)).map((d) => [d.name, d.options]));
        const add = (l: Listed, card: UnsavedCard | undefined) => {
          if (!card) return;
          const deck = card.event.cards[0]!.deck;
          unsaved.set(l, viewOf(card, decks.get(deck) ?? DEFAULT_DECK_OPTIONS));
        };
        for (const w of made) add(w, words?.made.get(w.key));
        const listed = new Set([...unsaved.values()].map((v) => v.card.id));
        for (const id of asExtra) if (!listed.has(id)) add(id, deps.wordCards?.unsaved(id));
      }
      const shownNow = withUnsaved(q.cards, [...plan.order, ...(extra?.ids ?? [])], unsaved).slice(
        0,
        QUEUE_LIMIT,
      );
      const p = await params(lang);
      const own = await ownSentences(lang);
      const cards: ReviewCard[] = [];
      const listed = await loadStarterWords();
      for (const shown of shownNow) {
        // A card made before the list had the article of a second meaning shows the list's.
        const v = { ...shown, note: await noteWithListedArticle(listed, shown.note) };
        const media = await repo.nativeMedia(lang, mediaNames(v));
        const card = reviewCard(v, p, at, own, media);
        if (card.word) {
          card.spoken = wordClipText(card.word, card.article);
          const ids = await noteClipIds(v.note, card.word);
          if (ids.word) card.wordAudio = ids.word;
          if (ids.sentence && card.sentence) card.sentenceAudio = ids.sentence;
        } else if (
          card.layout === "template" &&
          v.note.key &&
          ![...card.audioFront, ...card.audioBack].some((name) => card.media[name])
        ) {
          // A card of an imported deck with no sound of its own (none named, or the files did not
          // come with the deck): the word of its note (its dictionary form) is said from the audio
          // pack when the pack has it, else by the voice.
          card.spoken = wordClipText(v.note.key, v.note.article);
          card.wordAudio = await clipId("word", card.spoken);
        }
        const { key } = v.note;
        if (card.isNew && key && (plan.newKeys.has(key) || extra?.kind === "new"))
          card.newWord = key;
        cards.push(card);
      }
      return {
        ...q,
        ...counted(q, plan, made),
        cards,
        done: plan.done,
        waits: words?.later.length ?? 0,
        ...(q.remaining === undefined ? {} : { remaining: q.remaining + unsaved.size }),
        // As with every card that can be asked now.
        ...(unsaved.size > 0 && !q.waiting ? { nextDue: null } : {}),
      };
    },

    async reviewIntervals(shownId) {
      const lang = await deps.lang();
      const at = now();
      const v = await cardShown(lang, shownId, at);
      if (!v) return null;
      const { schedule } = v.card;
      const plain = await plainAnswers(lang, schedule, v.options, at);
      const all = await balanced(lang, plain, schedule, v.options, at);
      const dayEnd = nextStudyDayStart(at);
      const says = (r: CardRating) => formatWait(cardNotBefore(all[r], dayEnd).due, at, dayEnd);
      return { 1: says(1), 2: says(2), 3: says(3), 4: says(4) };
    },

    answerReview: (...answer) => services.keepReview!(...answer)(),

    // The next card is shown at once, so the answer counts from here.
    keepReview: (shownId, rating, durationMs, answeredAt, seen) =>
      keepAnswer(
        shownId,
        rating,
        durationMs,
        answeredAt ?? now(),
        seen,
        deps.wordCards?.unsaved(shownId),
      ),

    undoReview: (cardId, reviewId) => services.keepUndo!(cardId, reviewId)(),

    keepUndo: (shownId, answer) =>
      (deps.asked ?? keepsNothing).hold("undoReview", [shownId, answer], async (kept) => {
        const lang = await deps.lang();
        const cardId = cardOfShown(shownId);
        const reviewId =
          typeof answer === "string" ? answer : await repo.nativeReviewAt(lang, cardId, answer);
        if (reviewId === null) return;
        const last = typeof answer === "string" ? await repo.nativeLastReview(lang) : null;
        const at = typeof answer === "number" ? answer : last?.reviewId === answer ? last.at : null;
        const undone: AppEvent = { type: "CardReviewUndone", lang, cardId, reviewId };
        const saving = repo.appendAll([
          undone,
          ...(at === null ? [] : await markBack(lang, cardId, at)),
        ]);
        kept.done();
        await saving;
        deps.changed();
      }),

    async mediaFile(blobId) {
      const b = await repo.getBlob(blobId);
      return b ? new Blob([b.bytes as BlobPart], { type: b.type }) : null;
    },

    async nativeDecks() {
      const lang = await deps.lang();
      const decks = await repo.nativeDecks(lang, now());
      const { cards } = await repo.nativeCollection(lang, []);
      const decay = paramsDecay(await params(lang));
      const stabilities = new Map<string, number[]>();
      for (const c of cards) {
        if (c.schedule?.state !== 2 || c.suspended) continue;
        stabilities.set(c.deck, [...(stabilities.get(c.deck) ?? []), c.schedule.stability]);
      }
      // Numbers in their order: "Woorden 1–500" before "Woorden 501–1000".
      decks.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
      return decks.map((d) => ({
        ...d,
        load: LOAD_RETENTIONS.map((retention) => ({
          retention,
          perDay: Math.round(
            dailyLoad(stabilities.get(d.name) ?? [], retention, decay, d.options.maxInterval),
          ),
        })),
      }));
    },

    async setDeckOptions(deck, options) {
      await repo.append({ type: "NativeDeckOptionsSet", lang: await deps.lang(), deck, options });
    },

    async openPackage(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sqlite = deps.sqlite();
      try {
        const col = await readAnkiPackage(bytes, sqlite.open);
        const token = `${file.name}:${now()}`;
        opened.clear();
        opened.set(token, { col, here: wordsHere(await deps.profile()) });
        return { token, decks: packageDecks(col) };
      } finally {
        sqlite.dispose();
      }
    },

    mergeWords: () =>
      inTurn(async () => {
        const lang = await deps.lang();
        const found = await wordsIn.look(lang);
        const merged = await wordsIn.mergeSame(lang, found);
        const backup = merged ? tell(lang) : {};
        if (merged) wordsChanged();
        const kept = new Set(readLocalJSON(KEPT_APART) as string[] | undefined);
        const english = englishWords((await loadStarterWords()).map((w) => w.gloss));
        return {
          merged,
          ...backup,
          pairs: nearPairs(await wordsIn.wordNotes(lang, found.candidates), kept, english),
        };
      }),

    mergePair: (pair: NearPair) =>
      inTurn(async () => {
        const lang = await deps.lang();
        // As they are now: one of the two can have gone into another word since they were listed.
        const { notes } = await repo.nativeMerged(lang);
        const stayed = (id: number) => [...notes].find(([, from]) => from.includes(id))?.[0] ?? id;
        const ids = new Set([pair.keep.note.id, pair.drop.note.id].map(stayed));
        const group = (await repo.nativeWordNotes(lang)).filter((n) => ids.has(n.note.id));
        if (group.length < 2) return;
        await wordsIn.mergeNotes(lang, [group]);
        wordsChanged();
      }),

    async ankiConversion(): Promise<AnkiConversion> {
      const lang = await deps.lang();
      const { candidates, ankiNotes } = await wordsIn.look(lang);
      const known = candidates.filter(knownWord);
      const levels = known.filter((c) => c.known.starter).length;
      const out: AnkiConversion = {
        words: known.length,
        levels,
        rarer: known.length - levels,
        stay: ankiNotes - known.length,
      };
      // The example: a level word with a picture and many reviews, if there is one.
      const reviews = new Map(
        (await repo.nativeWordNotes(lang)).map((n) => [n.note.id, n.reviews] as const),
      );
      const score = ({ word, known: k }: (typeof known)[number]) =>
        (k.starter ? 2e6 : 0) + (word.hasPicture ? 1e6 : 0) + (reviews.get(word.note.id) ?? 0);
      const best = [...known].sort((a, b) => score(b) - score(a))[0];
      const made = best && (await madeOf(best));
      if (best && made) {
        const pick = best.word;
        out.example = {
          before: {
            word: pick.word,
            gloss: pick.gloss,
            picture: pick.hasPicture,
            deck: pick.cards[0]!.deck,
            reviews: reviews.get(pick.note.id) ?? 0,
          },
          after: {
            headword: stripTags(made.note.fields[0] ?? ""),
            gloss: made.note.gloss ?? "",
            sentence: stripTags(made.note.fields[2] ?? ""),
            picture: pick.hasPicture,
            deck: made.deck,
          },
        };
      }
      return out;
    },

    convertAnkiWords: (onProgress) =>
      inTurn(async () => {
        const lang = await deps.lang();
        // Settings has saved a backup itself.
        const { done } = await wordsIn.all(lang, { backup: false, onProgress });
        await reviseStarter(lang);
        await syncReverse(lang);
        wordsChanged();
        return done;
      }),

    finishWords: () =>
      inTurn(async () => {
        if (!wordsHere(await deps.profile())) return { done: 0, merged: 0, waiting: false };
        const lang = await deps.lang();
        const r = await wordsIn.finish(lang, () => settle("import"));
        if (r.done || r.merged) wordsChanged();
        const file = wordsIn.unsaid(lang);
        // Every word joined since the file was saved, also by a run that stopped.
        const words = file ? (await repo.nativeMerged(lang)).notes.size : 0;
        if (!file || !words) return r;
        wordsIn.said(lang);
        return { ...r, backup: { file, words } };
      }),

    async wordSources() {
      const notes = await repo.nativeWordNotes(await deps.lang());
      return {
        fromAnki: notes.filter((n) => n.origin !== "vuurtoren").map((n) => n.note.key!),
        rarer: notes
          .filter((n) => n.note.zipf !== undefined && n.note.notetypeId === VUURTOREN_NOTETYPE.id)
          .map((n) => ({ key: n.note.key!, zipf: n.note.zipf! })),
      };
    },

    keepPairApart(pair: NearPair) {
      const kept = (readLocalJSON(KEPT_APART) as string[] | undefined) ?? [];
      writeLocalJSON(KEPT_APART, [...new Set([...kept, pairId(pair)])]);
    },

    importPackage: (token, decks, onProgress) =>
      inTurn(async () => {
        const file = opened.get(token);
        if (!file) throw new Error("Open the file again.");
        const lang = await deps.lang();
        const imp = await buildNativeImport(
          file.col,
          decks,
          await importDeps(lang, "apkg", onProgress),
        );
        const summary = await bringIn(lang, imp, file.here, onProgress);
        // Until here the file can be tried again.
        opened.delete(token);
        return summary;
      }),

    moveFromAnki: (onProgress, stop) =>
      inTurn(async () => {
        const profile = await deps.profile();
        const lang = await deps.lang();
        const client = await deps.anki();
        const existing = new Set(await client.deckNames());
        const decks = [
          ...new Set([...profile.sources.map((s) => s.deck), ...destinationDecks(profile)]),
        ].filter((d) => existing.has(d));
        onProgress?.("Reading your decks in Anki");
        const col = await collectionFromAnki(client, decks, onProgress);
        const imp = await buildNativeImport(col, decks, await importDeps(lang, "anki", onProgress));
        return bringIn(lang, imp, wordsHere(profile), onProgress, stop);
      }),

    exportPackage: async (decks, onProgress, stop) =>
      packageOf(decks, (await deps.exportClips?.(stop)) ?? deps.audioClip, onProgress, stop),

    async moveToAnki(withHistory, onProgress) {
      const profile = await deps.profile();
      if (profileMode(profile) !== "native") throw new Error("Your words are already in Anki.");
      const lang = await deps.lang();
      const client = await deps.anki();
      const col = await repo.nativeCollection(lang, []);
      const r = await moveToAnki(
        client,
        {
          ...col,
          media: Object.entries(col.media).map(([name, blobId]) => ({
            name,
            bytes: async () => (await repo.getBlob(blobId))?.bytes ?? null,
          })),
          params: await params(lang),
          now: now(),
          withHistory,
        },
        onProgress,
      );
      // As it is now: the move takes a while, and another device's change can have come in.
      const latest = await deps.profile();
      // Vuurtoren reads the moved decks: its own note type where words were added.
      const vuurtorenDecks = new Set(destinationDecks(latest));
      const sources = [...latest.sources];
      for (const deck of r.decks) {
        if (sources.some((s) => s.deck === deck) || vuurtorenDecks.has(deck)) continue;
        sources.push({
          deck,
          modelName: NOTE_TYPE,
          wordField: NOTE_FIELDS[0],
          glossField: NOTE_FIELDS[1],
          sentenceField: NOTE_FIELDS[2],
        });
      }
      await deps.saveProfile({ ...latest, mode: "connected", sources });
      deps.changed();
      return {
        added: r.added,
        existing: r.existing,
        skipped: r.skipped,
        scheduled: r.scheduled,
        reviews: r.reviews,
        ...(r.mediaLeft ? { mediaLeft: r.mediaLeft } : {}),
      };
    },

    async tuning() {
      const lang = await deps.lang();
      return info(await repo.fsrsParams(lang), (await repo.nativeStats(lang)).reviews);
    },

    optimiseNow: tune,

    async autoTune() {
      if (profileMode(await deps.profile()) !== "native") return null;
      const lang = await deps.lang();
      // At the start of the app, and nobody waits for it.
      const behind = takeTurn(repo, () => "later");
      const rec = await behind.fsrsParams(lang);
      const history = (await behind.nativeStats(lang)).reviews;
      // Not within a day of the last tuning (here, or on another device and synced), so two
      // devices do not tune one after the other.
      if (!tuningDue(rec, history, now()) || history < MIN_TRAINING_REVIEWS) return null;
      return tune();
    },

    async lastReview() {
      return repo.nativeLastReview(await deps.lang());
    },

    async starterLevels() {
      const held = starterLevelsHeld(await repo.nativeDecks(await deps.lang(), now()));
      return { held, all: STARTER_LEVELS, from: (await deps.profile()).starterFrom ?? 1 };
    },

    async addStarterLevels({ levels, from }, onProgress) {
      const lang = await deps.lang();
      const words = await loadStarterWords();
      const at = now();
      const held = new Map<string, NativeCard[]>();
      for (const k of await repo.nativeKeyCards(
        lang,
        words.flatMap(starterKeys),
        studyDayStart(at),
      ))
        held.set(k.key, [...(held.get(k.key) ?? []), k.card]);
      const profile = await deps.profile();
      // 1 is the default the first visit passes, so it never replaces a saved level.
      if (from !== undefined && from !== 1 && from !== profile.starterFrom) {
        markFoundLevel(null);
        await deps.saveProfile({ ...profile, starterFrom: from });
      }
      const result = await addStarterWords((e) => repo.append(e), {
        lang,
        words,
        levels,
        held,
        tags: profile.tags,
        ...(onProgress ? { onProgress } : {}),
      });
      await reviseStarter(lang);
      await syncReverse(lang);
      deps.changed();
      return { added: result.added, skipped: result.skipped };
    },

    async setStarterFrom(level) {
      const profile = await deps.profile();
      markFoundLevel(null);
      await deps.saveProfile({ ...profile, starterFrom: level });
      deps.changed();
    },
  };

  /**
   * English → Dutch cards follow the setting: on, each word of Vuurtoren's own type gets one once
   * its first card was answered (so it waits until you know the word one way), and the ones the
   * setting suspended come back; off, they are suspended, keeping their history. A card suspended in
   * Anki stays suspended. Ids follow the first card's, so two devices make the same card.
   */
  /** Whether this collection has English → Dutch cards (checked once, then kept). */
  let reverseMade: boolean | null = null;
  async function syncReverse(lang: string): Promise<void> {
    const on = (await deps.reverseCards?.()) ?? false;
    // Off and none made yet: nothing to look at (the review count asks often).
    if (!on && !reverseMade) return;
    const r = await repo.nativeReverse(lang);
    reverseMade = r.cards.length > 0;
    if (on && r.missing.length) {
      await repo.append({
        type: "NativeNotesAdded",
        lang,
        origin: "vuurtoren",
        notetypes: [VUURTOREN_NOTETYPE],
        notes: r.missing.map((m) => m.note),
        cards: r.missing.map((m) => ({
          id: m.cardId * 10 + 1,
          noteId: m.note.id,
          ord: 1,
          deck: m.deck,
          position: m.position + 0.5,
        })),
      });
    }
    const flip = r.cards.filter((c) => (on ? c.suspended && c.held : !c.suspended));
    if (flip.length)
      await repo.append({
        type: "NativeCardsChanged",
        lang,
        reason: "reverse",
        changes: flip.map((c) => ({ cardId: c.id, suspended: !on })),
      });
  }

  /**
   * Starter words corrected since the learner's cards were made: notes that still have the
   * old text take the new one (another device doing the same is harmless, the event changes
   * only notes that still have the old text). Checked again only when the starter file, the
   * levels held or the notes (count, highest id) change on this database, or the check itself
   * (STARTER_CHECK_VERSION): reading every note and card (about 4 MB) each session made the
   * first review screen slow.
   */
  const revised = new Set<string>();
  async function reviseStarter(lang: string): Promise<void> {
    if (revised.has(lang)) return;
    revised.add(lang);
    const key = `vuurtoren.starterChecked.${lang}`;
    const file = await starterStamp();
    const stamp = async (levels: number[]) => {
      const mark = await repo.nativeNotesMark(lang);
      return JSON.stringify({
        db: repo.deviceId,
        v: STARTER_CHECK_VERSION,
        stamp: `${file}:${levels.join(",")}:${mark.count}:${mark.maxId}`,
      });
    };
    const levels = starterLevelsHeld(await repo.nativeDecks(lang, now()));
    if (deps.storage?.getItem(key) === (await stamp(levels))) return;
    const [words, revisions, notes] = await Promise.all([
      loadStarterWords(),
      loadStarterRevisions(),
      repo.nativeWordNotes(lang),
    ]);
    // Words converted from Anki keep their origin and id but carry the starter text, so they
    // count; a note is matched by its old English and sentence, not by where it came from.
    const changes = await starterRevisions(
      words,
      revisions,
      notes.map((n) => n.note),
    );
    if (changes.length) await repo.append({ type: "NativeNotesRevised", lang, notes: changes });
    // Second meanings came after the levels were added: their cards, for the levels held.
    if (levels.length) {
      const keys = [...new Set(notes.flatMap((n) => (n.note.key ? [n.note.key] : [])))];
      const held = new Map<string, NativeCard[]>();
      for (const k of await repo.nativeKeyCards(lang, keys, studyDayStart(now())))
        held.set(k.key, [...(held.get(k.key) ?? []), k.card]);
      const profile = await deps.profile();
      await addStarterMeanings((e) => repo.append(e), {
        lang,
        words,
        levels,
        held,
        tags: profile.tags,
      });
    }
    // Stamped after the check: the second meanings it added are notes too.
    deps.storage?.setItem(key, await stamp(levels));
  }

  /** A due card of the day's plan, and the start of its day: an answer since then has done it. */
  interface PlannedCard {
    id: number;
    since: number;
  }
  type CardToAnswer = Pick<NativeKeyCard, "card" | "options">;

  /**
   * The planned card, or the one it was merged into since, unless that was answered since, taken out
   * of the reviews, or has another word. The same word with its meaning named is no other word: a
   * word from Anki gets that when it comes in, and it can be merged under that name after.
   */
  async function plannedCard(lang: string, key: string, { id, since }: PlannedCard) {
    const cardId = await repo.nativeCardNow(lang, id);
    const v = await repo.nativeCard(lang, cardId);
    const word = v?.note.key;
    const same = cardId !== id || word === key || (word && splitMeaningKey(word).lemma === key);
    if (!v || v.card.suspended || !same) return undefined;
    return (v.card.schedule?.lastReview ?? -Infinity) < since ? v : undefined;
  }

  const isDue = (c: CardToAnswer): boolean =>
    !c.card.schedule || c.card.schedule.due < studyDayStart(now()) + DAY_MS;

  /**
   * The word's review card when it is due today, or, for a wrong answer, any review card of the
   * word: a miss on a card that is not due yet is Again. One answer per word a day.
   */
  async function dueCard(
    lang: string,
    key: string,
    rating: CardRating,
  ): Promise<CardToAnswer | undefined> {
    const start = studyDayStart(now());
    const cards = (await repo.nativeKeyCards(lang, [normalizeKey(key)], start)).filter(
      (c) => c.card.schedule?.state === 2 && !c.card.suspended,
    );
    if (cards.some((c) => c.answeredToday)) return undefined;
    return cards.find(isDue) ?? (rating === 1 ? cards[0] : undefined);
  }

  /** A card that a merge put in the place of a planned one can be not due: a miss is as above. */
  const planRating = (grade: Grade, c: CardToAnswer): CardRating =>
    grade !== "good" && grade !== "easy" && !isDue(c) ? 1 : RATING_OF[grade];

  /**
   * The card that the first answer to a new word starts: the one the lesson was made for (`was`),
   * also when its word has another name by now, unless a card of the word was answered since. When
   * it went into an answered card, the answer is for that one, as it is when the merge comes after
   * the answer. Without a card from the lesson it is the word's first new card.
   */
  async function newCard(
    lang: string,
    key: string,
    was?: PlannedCard,
  ): Promise<CardToAnswer | undefined> {
    const cardsOf = (word: string, since: number) =>
      repo.nativeKeyCards(lang, [normalizeKey(word)], since);
    const planned = was && (await plannedCard(lang, key, was));
    if (!planned) {
      // The lesson's card, or the one it went into, has the answer of its day already.
      const v = was && (await repo.nativeCard(lang, await repo.nativeCardNow(lang, was.id)));
      if (v && (v.card.schedule?.lastReview ?? -Infinity) >= was.since) return undefined;
      return firstNewCard(await cardsOf(key, studyDayStart(now())));
    }
    if (planned.card.id !== was.id) return planned;
    const answered =
      planned.card.schedule ||
      (await cardsOf(planned.note.key ?? key, was.since)).some((c) => c.answeredToday);
    return answered ? undefined : planned;
  }

  let feeding: Promise<unknown> = Promise.resolve();
  /**
   * Native mode: an answer to a word outside the review screen (a Practice exercise, a reader
   * blank) answers the card `find` gives. One at a time, so two answers at the same moment do not
   * both find the card open. Returns whether a card was answered.
   */
  function feedWord(
    find: (lang: string) => Promise<CardToAnswer | undefined>,
    rating: (card: CardToAnswer) => CardRating,
    durationMs: number,
    via: "practice" | "cloze",
    saved?: (review: LessonReview) => void,
  ): Promise<boolean> {
    const mine = feeding.then(async () => {
      if (profileMode(await deps.profile()) !== "native") return false;
      const lang = await deps.lang();
      const target = await find(lang);
      if (!target) return false;
      const review = await answerFor(lang, target, rating(target), durationMs, via);
      saved?.(review);
      return true;
    });
    feeding = mine.catch(() => undefined);
    return mine;
  }

  async function answerFor(
    lang: string,
    target: CardToAnswer,
    rating: CardRating,
    durationMs: number,
    via: "practice" | "cloze",
  ): Promise<LessonReview> {
    const at = now();
    const prev = target.card.schedule;
    const schedule = await scheduleAfter(lang, prev, target.options, rating, at);
    const ms = Math.max(0, Math.round(durationMs));
    const { id } = await repo.append({
      type: "CardReviewed",
      lang,
      cardId: target.card.id,
      rating,
      at,
      durationMs: ms,
      schedule,
      notBefore: nextStudyDayStart(at),
      ...(prev ? { previous: prev } : {}),
      via,
    });
    deps.changed();
    return { id, cardId: target.card.id, at, ms, ...(prev ? { previous: prev } : {}) };
  }

  /**
   * "I said it right": saves `answer`, and with it a Good in the place of `review`, given to the
   * card as it was before it. Both in one write.
   */
  function correct(lang: string, review: LessonReview, answer: AppEvent): Promise<void> {
    const mine = feeding.then(async () => {
      const { at, previous } = review;
      const v = await repo.nativeCard(lang, await repo.nativeCardNow(lang, review.cardId));
      if (!v) {
        await repo.append(answer);
        return;
      }
      const schedule = await scheduleAfter(lang, previous, v.options, 3, at, v.card.schedule);
      await repo.appendAll([
        answer,
        {
          type: "CardReviewed",
          lang,
          cardId: review.cardId,
          rating: 3,
          at,
          durationMs: review.ms,
          schedule,
          notBefore: nextStudyDayStart(at),
          ...(previous ? { previous } : {}),
          via: "practice",
          corrects: review.id,
        },
      ]);
      deps.changed();
    });
    feeding = mine.catch(() => undefined);
    return mine;
  }

  const evidence = {
    /** An exercise of the day's plan was answered for its `card`. */
    exercise: (
      key: string,
      grade: Grade,
      ms: number,
      card: PlannedCard,
      saved?: (review: LessonReview) => void,
    ) =>
      feedWord(
        (lang) => plannedCard(lang, key, card),
        (c) => planRating(grade, c),
        ms,
        "practice",
        saved,
      ),
    correct,
    /** The first answer to a new word of the day's plan starts its card. */
    introduce: (
      key: string,
      grade: "good" | "hard",
      card?: PlannedCard,
      saved?: (review: LessonReview) => void,
    ): Promise<boolean> =>
      feedWord(
        (lang) => newCard(lang, key, card),
        (c) => planRating(grade, c),
        0,
        "practice",
        saved,
      ),
    /** A reader blank was answered (first answer per blank). */
    cloze: (key: string, correct: boolean, hinted: boolean) =>
      evidence.keepCloze(key, correct, hinted)(),
    /** `cloze`, kept from now and answered when the result is called. After its day the card is asked again. */
    keepCloze: (key: string, correct: boolean, hinted: boolean, at: number = now()) =>
      (deps.asked ?? keepsNothing).hold("cloze", [key, correct, hinted, at], async () => {
        if (nextStudyDayStart(at) <= now()) return false;
        const rating = !correct ? 1 : hinted ? 2 : 3;
        return feedWord(
          (lang) => dueCard(lang, key, rating),
          () => rating,
          0,
          "cloze",
        );
      }),
    // Reading past a word or looking it up is not recall: it moves no review date.
  };

  /**
   * The words of today's cards (the ones Due today counts, new ones too), each with the time its
   * card came due (a new card: the start of the day), earliest first. A card in a step is among
   * them, with the end of its step.
   */
  async function todayWords(): Promise<{ key: string; due: number }[]> {
    if (profileMode(await deps.profile()) !== "native") return [];
    // As late as the count looks for the ends of steps.
    const at = Math.min(now() + LEARN_AHEAD_MS, nextStudyDayStart(now()) - 1);
    const { day, q, cardless } = await todayQueue(Number.MAX_SAFE_INTEGER, undefined, at);
    const due = new Map<string, number>(cardless.map((c) => [c.key, day]));
    for (const { card, note } of q.cards) {
      if (!note.key) continue;
      const at = card.schedule?.due ?? day;
      due.set(note.key, Math.min(at, due.get(note.key) ?? Infinity));
    }
    return [...due]
      .map(([key, at]) => ({ key, due: at }))
      .sort((a, b) => a.due - b.due || a.key.localeCompare(b.key));
  }

  /** An answer that an earlier page left, as `keepAnswer` kept it. */
  const reviewAgain = (
    shownId: number,
    rating: CardRating,
    durationMs: number,
    at: number,
    seen?: number,
    made?: UnsavedCard,
  ) => keepAnswer(shownId, rating, durationMs, at, seen, made)();

  return {
    services,
    evidence,
    todayWords,
    saveFoundStart,
    reviewAgain,
    invalidate: () => {
      ownIndex = null;
      deps.wordCards?.forget();
    },
  };
}
