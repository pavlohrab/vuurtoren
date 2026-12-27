/**
 * A lesson (docs/dev/algorithms.md 5.7): about 10 words, each once at the exercise the Elo model
 * and the guard rail choose; due items first, then need × use. A missed word comes back once at
 * the end, one step easier (`comeBack`). FSRS decides when, Elo decides how hard.
 * Deterministic for a given rng.
 */
import { withArticle } from "./articles.js";
import { askedEnglish } from "./askedEnglish.js";
import { generate, meaningAmongAll, metIn, withoutMetSentence } from "./generate.js";
import { replay, type EloAnswer, type GripStart } from "./elo.js";
import {
  STEP_OF,
  chooseExercise,
  missesByPoint,
  openRung,
  recentKinds,
  stageOf,
  type ChooseInput,
  type GrammarPoint,
} from "./choose.js";
import { sharesMeaning } from "./distractors.js";
import { studyDayStart } from "../native/text.js";
import { pickWords, type WordSignals } from "./select.js";
import { validSpan } from "./sentences.js";
import { createRng, type Rng } from "./rng.js";
import {
  SKILL_OF,
  type Exercise,
  type ExerciseKind,
  type ItemState,
  type Skill,
  type WordData,
} from "./types.js";

const DAY_MS = 86_400_000;
/** The lesson sizes to choose from. */
export const LESSON_SIZES = [5, 10, 15, 20] as const;
export const LESSON_SIZE = 10;
/** A grammar point missed this often in the last week gets more room. */
const WEAK_POINT_MISSES = 2;

const KINDS = Object.keys(STEP_OF) as ExerciseKind[];

export interface LessonInput {
  words: readonly WordData[];
  signals: readonly WordSignals[];
  states: readonly ItemState[];
  answers: readonly EloAnswer[];
  /**
   * Number of words (default 10). Planned items, then known checks, count toward it, and those
   * past it are left out.
   */
  size?: number;
  now: number;
  /** The language server can hear speech: "say" exercises may come in. */
  speaking?: boolean;
  /** An AI is set up to check sentences: "use" exercises may come in. */
  writing?: boolean;
  /** The reader's target share of known words (the staircase, 4.6); default 0.95. */
  coverage?: number;
  /**
   * A beginner (few words known yet): no perfect-tense and no past-tense exercises, grammar that
   * comes later in the course.
   */
  beginner?: boolean;
  /**
   * For a learner at A1: a word that has nothing at its open rung is asked for its meaning before it
   * is typed, among words of every sort when its own has too few. A word whose sentences are too
   * short to build with, as "de" or "ik", gets its meaning again until the learner is at A2 or a
   * longer sentence comes.
   */
  meaningFirst?: boolean | undefined;
  /** Only these words (a lesson's source: this page, mistakes…); default all. */
  only?: ReadonlySet<string>;
  /**
   * The words of `only` are asked at this rung. A word that has nothing there gets what the plan
   * would give it: the next rung down, else its lowest kind above.
   */
  atRung?: 1 | 2 | 3 | undefined;
  dueOnly?: boolean;
  /**
   * The learner's start day (S29b), null before there is one. Given, a rung must be opened, a word does
   * not get a kind it had the last day it was asked when another fits, and a meaning choice has its
   * sentence.
   */
  startDay?: number | null | undefined;
  /**
   * The planned items of a plan lesson, built in place of the due ones, whatever their due date.
   * Each is asked at the word's open rung, or the next one down, and keeps its own skill. A word
   * with nothing there gets its lowest kind above it. An item whose word is missing or fits no
   * kind is left out, so the caller compares by key and skill.
   */
  scheduled?: readonly Item[] | undefined;
  /** Words marked "I know it" that get their one Understand check. */
  knownChecks?: ReadonlySet<string> | undefined;
  /**
   * Words asked at Build without right answers at Understand: new words from below the stop (S13)
   * and words remembered on two days on their flashcards.
   */
  startAtBuild?: ReadonlySet<string> | undefined;
  /** The kinds a word cannot be asked in now: no voice on the device, or the app skipped one. */
  cannot?: ((key: string) => ReadonlySet<ExerciseKind>) | undefined;
  /**
   * Skills the learner switched off, for the planned items and the words of `only`. The word gets another kind of its open
   * rung, else one of the next rung down, else the easiest one that fits. A word that has no other
   * kind is asked as if nothing were off. `cannot` holds over this. A known check and the meet card do
   * not read it.
   */
  avoid?: ReadonlySet<Skill> | undefined;
}

/** A word in one skill, the unit that is scheduled. */
interface Item {
  key: string;
  skill: Skill;
  /** The card or new word a planned item stands for; its exercise gets the same. */
  cardId?: number;
  startsCard?: true;
  /**
   * It stands for a place for a sentence: the word is asked in a sentence or not at all, in the
   * exercise's own skill, and the answer grades no card.
   */
  inSentence?: true;
}

const startOf = (s: WordSignals | undefined): GripStart => ({
  pKnown: s?.pKnown ?? 0.3,
  recentTaps: s?.recentTaps ?? 0,
  netClozes: s?.netClozes ?? 0,
  ...(s?.forgetting !== undefined ? { forgetting: s.forgetting } : {}),
});

/** Building uses 4–7 words; filling a gap up to 12 (5.7.4). */
const BUILD_MAX_WORDS = 7;
const GAP_MAX_WORDS = 12;
/** Other unknown words allowed: none when building, one when filling a gap. */
const BUILD_MAX_UNKNOWN = 0;
const GAP_MAX_UNKNOWN = 1;

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** The word with only the sentences an exercise kind may use (the sentence guard rail). */
export function forKind(word: WordData, kind: ExerciseKind, coverage = 0.95): WordData {
  // A meaning choice shows the sentence the word was met in, however long.
  if (kind === "meaning-choice") return word;
  const build =
    kind === "scramble" || kind === "dictation" || kind === "say" || kind === "listen-build";
  const max = build ? BUILD_MAX_WORDS : GAP_MAX_WORDS;
  const unknown = build ? BUILD_MAX_UNKNOWN : GAP_MAX_UNKNOWN;
  // Not above your reading level: the unknown share stays within what the reader allows.
  const fits = (x: { text: string; unknown?: number }) => {
    const n = words(x.text);
    const u = x.unknown ?? 0;
    return n <= max && u <= unknown && (u === 0 || u / n <= 1 - coverage);
  };
  return { ...word, sentences: word.sentences.filter(fits) };
}

/** What of a lesson says which kinds a word can be asked in. */
type Askable = Pick<
  LessonInput,
  "speaking" | "writing" | "beginner" | "meaningFirst" | "coverage" | "startDay" | "cannot"
>;

/** The word without its past forms: a beginner is asked for the present. */
function withoutPast(word: WordData): WordData {
  if (!word.forms?.past) return word;
  const forms = { ...word.forms };
  delete forms.past;
  return { ...word, forms };
}

/** Every exercise the generators can make for a word (one per kind), one after the other. */
function* eachCandidate(
  word: WordData,
  pool: readonly WordData[],
  rng: Rng,
  input: Askable,
): Generator<Exercise> {
  const { speaking, writing, beginner, coverage } = input;
  const cannot = input.cannot?.(word.key);
  for (const kind of KINDS) {
    if (cannot?.has(kind)) continue;
    if (kind === "say" && !speaking) continue;
    if (kind === "use" && !writing) continue;
    if (kind === "perfect" && beginner) continue;
    const from = beginner && kind === "verb-form" ? withoutPast(word) : word;
    const ex =
      generate(kind, forKind(from, kind, coverage), pool, rng) ??
      (kind === "meaning-choice" && input.meaningFirst ? meaningAmongAll(word, pool, rng) : null);
    // Building needs the sentence's English on top (5.7.4); without it, no building.
    if (ex && !((ex.kind === "scramble" || ex.kind === "listen-build") && !ex.prompt.translation))
      yield input.startDay === undefined ? withoutMetSentence(ex) : ex;
  }
}

/**
 * A word whose English is right for another word too is not asked with the English alone when a
 * sentence can ask for it.
 */
function candidates(...a: Parameters<typeof eachCandidate>): Exercise[] {
  const all = [...eachCandidate(...a)];
  const inSentence = all.some((ex) => ex.kind === "cloze-typed");
  return inSentence && a[0].sameAnswers?.length ? all.filter((ex) => ex.kind !== "write") : all;
}

/**
 * Whether a lesson has an exercise for this word: any kind besides `use`, which a word that has
 * nothing else does not get.
 */
export function canAsk(word: WordData, pool: readonly WordData[], input: Askable): boolean {
  for (const ex of eachCandidate(word, pool, createRng(1), input))
    if (ex.kind !== "use") return true;
  return false;
}

/** The exercises in skills that are not switched off, or all of them when there is none. */
function switchedOn(from: Exercise[], avoid: ReadonlySet<Skill> | undefined): Exercise[] {
  if (!avoid?.size) return from;
  const on = from.filter((ex) => !avoid.has(SKILL_OF[ex.kind]));
  return on.some((ex) => ex.kind !== "use") ? on : from;
}

/**
 * One tile that doesn't belong, so building isn't only a puzzle (5.7.4): the other article, else
 * another form of a word in the sentence (loopt → loop, groot → grote).
 */
export function extraTile(pieces: readonly string[]): string | null {
  const has = new Set(pieces.map((p) => p.toLowerCase()));
  if (has.has("de") && !has.has("het")) return "het";
  if (has.has("het") && !has.has("de")) return "de";
  const verb = pieces.find((p) => /^\p{Ll}{3,}t$/u.test(p));
  if (verb && !has.has(verb.slice(0, -1))) return verb.slice(0, -1);
  const other = pieces.find((p) => /^\p{Ll}{3,}[^e]$/u.test(p) && !has.has(`${p}e`));
  return other ? `${other}e` : null;
}

/** Building gets its extra tile, at a stable place among the others. */
function withExtraTile(ex: Exercise): Exercise {
  if ((ex.kind !== "scramble" && ex.kind !== "listen-build") || !ex.pieces) return ex;
  const tile = extraTile(ex.pieces);
  if (!tile) return ex;
  const at = (ex.answer.length + tile.length) % (ex.pieces.length + 1);
  return { ...ex, pieces: [...ex.pieces.slice(0, at), tile, ...ex.pieces.slice(at)] };
}

/** The grammar page behind a kind, for the link after a miss (5.7.8). */
const TOPIC_OF: Partial<Record<ExerciseKind, string>> = {
  gender: "de-het",
  "adjective-e": "adjective-inflection",
  perfect: "perfect-tense",
  separable: "separable-verbs",
  scramble: "word-order-v2",
};

/** The grammar page of a kind, for answers that carry no topic. None for "verb-form". */
export const topicOfKind = (kind: ExerciseKind): string | undefined => TOPIC_OF[kind];

/** The grammar page and, where the generator gave none, the reason line. */
function withTopic(ex: Exercise): Exercise {
  const topic =
    ex.kind === "verb-form"
      ? /past/i.test(ex.instruction + ex.prompt.text)
        ? "imperfect-tense"
        : "present-tense"
      : TOPIC_OF[ex.kind];
  if (!topic) return ex;
  const why =
    ex.explanation ??
    (ex.kind === "scramble" ? "In a main clause the verb comes second." : undefined);
  return { ...ex, topic, ...(why ? { explanation: why } : {}) };
}

/** The text of the sentence an exercise uses, if any. */
const usedSentence = (ex: Exercise): string | undefined =>
  ex.prompt.sentence ??
  (ex.kind === "scramble" ||
  ex.kind === "listen-build" ||
  (ex.kind === "dictation" && ex.answer.includes(" "))
    ? ex.answer
    : undefined);

/** It asks for more of a sentence than the meaning of a word in it. */
const inSentence = (ex: Exercise): boolean =>
  STEP_OF[ex.kind] > 1 && usedSentence(ex) !== undefined;

/** "Where you met it": the word's first sentence, when the exercise used another one (5.7.4). */
function withMetIn(ex: Exercise, word: WordData): Exercise {
  const first = metIn(word);
  if (!first || usedSentence(ex) === first.text) return ex;
  return {
    ...ex,
    metIn: {
      text: first.text,
      ...(first.translation ? { translation: first.translation } : {}),
      ...(first.title ? { title: first.title } : {}),
    },
  };
}

/** Grammar points missed often in the last week. */
export function weakPoints(answers: readonly EloAnswer[], now: number): Set<GrammarPoint> {
  const out = new Set<GrammarPoint>();
  for (const [p, n] of missesByPoint(answers, now - 7 * DAY_MS))
    if (n >= WEAK_POINT_MISSES) out.add(p);
  return out;
}

/** Avoid the same kind twice in a row where possible (keeps the picked order otherwise). */
function spreadKinds(xs: Exercise[]): Exercise[] {
  const left = [...xs];
  const out: Exercise[] = [];
  while (left.length) {
    const prev = out[out.length - 1];
    let i = left.findIndex((e) => e.kind !== prev?.kind);
    if (i < 0) i = 0;
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

/**
 * The exercise at a rung, else at the next one down. A card word takes a "pick it" kind when the
 * word has nothing else.
 */
export function askAt(ask: ChooseInput, atRung: 1 | 2 | 3): Exercise | null {
  return (
    chooseExercise({ ...ask, atRung }) ??
    (ask.hasCard ? chooseExercise({ ...ask, hasCard: false, atRung: 1 }) : null)
  );
}

/**
 * The pick with the word's recent kinds left out (S23): the widest set that leaves another kind of
 * the same rung, else any kind of the rung. A card word gets one of them back before it gets "pick
 * the meaning".
 */
function rotate(
  pick: (avoid: ReadonlySet<ExerciseKind>, rung?: number) => Exercise | null,
  leaveOut: readonly ReadonlySet<ExerciseKind>[],
  hasCard: boolean,
): Exercise | null {
  const any = pick(new Set());
  if (!any) return null;
  const rung = stageOf(STEP_OF[any.kind]);
  for (const avoid of leaveOut) {
    const other = pick(avoid, rung);
    if (!other || stageOf(STEP_OF[other.kind]) !== rung) continue;
    if (!(hasCard && STEP_OF[other.kind] === 1 && STEP_OF[any.kind] > 1)) return other;
  }
  return any;
}

/**
 * For a planned item with nothing at its open rung or below: the lowest step above it, in the
 * item's own skill if it has one there. Never "use".
 */
function askAbove(
  ask: ChooseInput,
  skill: Skill,
  leaveOut: readonly ReadonlySet<ExerciseKind>[],
): Exercise | null {
  const above = ask.candidates.filter((ex) => ex.kind !== "use");
  const step = Math.min(...above.map((ex) => STEP_OF[ex.kind]));
  const lowest = above.filter((ex) => STEP_OF[ex.kind] === step);
  const own = lowest.filter((ex) => ex.skill === skill);
  const from = { ...ask, candidates: own.length ? own : lowest };
  return rotate((avoid) => chooseExercise({ ...from, atRung: 3, avoid }), leaveOut, ask.hasCard);
}

/**
 * The check of a word marked known: "pick it", or a step 2 kind for a card word. A word with nothing at
 * Understand gets its lowest kind above it, else its check would wait for ever.
 */
const askCheck = (ask: ChooseInput): Exercise | null =>
  (ask.hasCard ? null : chooseExercise({ ...ask, atRung: 1, cap: 1 })) ??
  askAt(ask, 1) ??
  askAbove(ask, "recognition", []);

/** Not graded and not recorded: "meet" and "pairs" (5.7.7). */
export const UNGRADED: ReadonlySet<ExerciseKind> = new Set(["meet", "pairs"]);

/** A new word shown first: its sound, meaning and the sentence where you met it. */
function meetCard(word: WordData): Exercise | null {
  const meaning = word.glosses[0];
  if (!meaning) return null;
  const s = word.sentences.find((x) => x.translation) ?? word.sentences[0];
  const shown = withArticle(word);
  return {
    id: `meet-${word.key}`,
    kind: "meet",
    skill: "recognition",
    key: word.key,
    instruction: "A new word",
    prompt: {
      text: shown,
      speak: shown,
      hint: meaning,
      ...(s ? { sentence: s.text } : {}),
      ...(s && validSpan(s) ? { blank: s.target } : {}),
      ...(s?.translation ? { translation: s.translation } : {}),
    },
    answer: shown,
  };
}

/** The English one of two words has on a card of pairs is right for the other one too. */
export const samePair = (a: WordData, b: WordData): boolean =>
  sharesMeaning(a.glosses.slice(0, 1), b.glosses) ||
  sharesMeaning(b.glosses.slice(0, 1), a.glosses);

/**
 * Match pairs for three to five words picked at step 1 (a warm-up, 5.7.7). A word whose English is
 * right for an earlier one is left out.
 */
export function pairsCard(words: readonly WordData[], rng: Rng): Exercise | null {
  const fit: WordData[] = [];
  for (const w of words)
    if (w.glosses[0] && fit.length < 5 && !fit.some((x) => samePair(x, w))) fit.push(w);
  const pairs = fit.map((w) => ({
    nl: withArticle(w),
    en: askedEnglish(w)!,
  }));
  if (pairs.length < 3) return null;
  return {
    id: `pairs-${Math.floor(rng() * 1e9)}`,
    kind: "pairs",
    skill: "recognition",
    key: words[0]!.key,
    instruction: "Match the pairs",
    prompt: { text: "" },
    pairs,
    answer: "",
  };
}

export function buildLesson(input: LessonInput, rng: Rng): Exercise[] {
  const size = input.size ?? LESSON_SIZE;
  const byKey = new Map(input.words.map((w) => [w.key, w]));
  const signals = input.signals.filter(
    (s) => byKey.has(s.key) && (!input.only || input.only.has(s.key)),
  );
  const sig = new Map(signals.map((s) => [s.key, s]));
  const due = input.states
    .filter((s) => s.due <= input.now && sig.has(s.key))
    .sort((a, b) => a.due - b.due);
  const all: readonly Item[] = input.scheduled?.filter((x) => sig.has(x.key)) ?? due;
  // A named word is asked once before another one is asked in its second skill.
  const named = input.only !== undefined && !input.dueOnly && !input.scheduled;
  const items = named ? all.filter((x, i) => all.findIndex((y) => y.key === x.key) === i) : all;
  const again = named ? all.filter((x) => !items.includes(x)) : [];
  const checkKeys = [...(input.knownChecks ?? [])].filter((k) => sig.has(k));
  const dueKeys = [...new Set(items.map((s) => s.key))];
  // All of them in their order: a word may have no exercise that fits, and the lesson stops when full.
  // A plan says what it asks: another word in an empty place would not be in its number.
  const keys =
    input.dueOnly || input.scheduled ? [] : pickWords(signals, dueKeys, Infinity, input.now);
  const starts = new Map([...dueKeys, ...keys, ...checkKeys].map((k) => [k, startOf(sig.get(k))]));
  const elo = replay(input.answers, starts);
  const favour = weakPoints(input.answers, input.now);
  /** The kinds planned words got in this lesson: a word in two skills is asked in two ways. */
  const given = new Map<string, Set<ExerciseKind>>();
  const build = (key: string, item?: Item, check = false) => {
    const word = byKey.get(key)!;
    const s = sig.get(key);
    const planned = input.scheduled !== undefined && item !== undefined;
    const atRung = !planned && !check && input.only?.has(key) ? input.atRung : undefined;
    const every = candidates(word, input.words, rng, input);
    const made = item?.inSentence ? every.filter(inSentence) : every;
    const available =
      !check && (planned || input.only?.has(key)) ? switchedOn(made, input.avoid) : made;
    // A planned item takes any kind, and so does a word at a rung; a due one only those of its skill.
    const choices =
      item && !planned && !atRung ? available.filter((ex) => ex.skill === item.skill) : available;
    const hasCard = s?.hasCard ?? false;
    const ask: ChooseInput = {
      key,
      state: word.state,
      hasCard,
      start: starts.get(key)!,
      candidates: choices,
      elo,
      answers: input.answers,
      favour,
    };
    const floor = word.state === "known" || input.startAtBuild?.has(key) ? 1 : 0;
    const recent = recentKinds(input.answers, key, studyDayStart(input.now));
    const had = given.get(key);
    const leaveOut = had ? [...recent.map((kinds) => new Set([...kinds, ...had])), had] : recent;
    let chosen: Exercise | null;
    if (check) chosen = askCheck(ask);
    else if (planned) {
      const open = openRung(input.answers, key, input.startDay ?? null, floor);
      chosen =
        rotate((avoid) => askAt({ ...ask, avoid }, open), leaveOut, hasCard) ??
        askAbove(ask, item.skill, leaveOut);
    } else if (atRung) {
      chosen =
        rotate((avoid) => askAt({ ...ask, avoid }, atRung), leaveOut, hasCard) ??
        askAbove(ask, item?.skill ?? "recall", leaveOut);
    } else if (input.startDay === undefined) {
      chosen =
        chooseExercise(ask) ??
        (item ? (choices.find((ex) => ex.kind !== "use") ?? choices[0] ?? null) : null);
    } else {
      const open = openRung(input.answers, key, input.startDay, floor);
      // A due item with nothing within the guard rail is asked, but never above its open rung.
      const guarded = chooseExercise({ ...ask, open }) !== null;
      chosen = rotate(
        (avoid, rung) => {
          const from = {
            ...ask,
            open,
            avoid,
            // The pick runs over all open rungs, so another kind is looked for in this one.
            candidates: rung ? choices.filter((ex) => stageOf(STEP_OF[ex.kind]) === rung) : choices,
          };
          if (guarded) return chooseExercise(from);
          return item ? askAt(from, open) : null;
        },
        leaveOut,
        hasCard,
      );
    }
    // A named word with no item is always asked: with nothing within reach it gets its lowest step above.
    if (!chosen && !item && !check && input.only?.has(key))
      chosen = askAbove(ask, "recall", leaveOut);
    if (!chosen) return null;
    const ex = withTopic(withExtraTile(withMetIn(chosen, word)));
    if (check) return { ...ex, knownCheck: true };
    // The answer is for the item that was due, as in the plan.
    if (atRung) return item ? { ...ex, skill: item.skill } : ex;
    if (!planned) return ex;
    given.set(key, new Set([...(had ?? []), ex.kind]));
    if (item.inSentence) return ex;
    return {
      ...ex,
      skill: item.skill,
      askedRung: stageOf(STEP_OF[ex.kind]) as 1 | 2 | 3,
      ...(item.cardId !== undefined ? { cardId: item.cardId } : {}),
      ...(item.startsCard ? { startsCard: item.startsCard } : {}),
    };
  };
  const reviews: Exercise[] = [];
  for (const item of items) {
    if (reviews.length >= size) break;
    const ex = build(item.key, item);
    if (ex) reviews.push(ex);
  }
  const checks: Exercise[] = [];
  for (const key of checkKeys) {
    if (reviews.length + checks.length >= size) break;
    const ex = build(key, undefined, true);
    if (ex) checks.push(ex);
  }
  const reviewed = new Set(reviews.map((ex) => ex.key));
  const tracked = new Set(
    input.states.filter((item) => item.due > input.now).map((item) => `${item.key}\0${item.skill}`),
  );
  const extra: Exercise[] = [];
  for (const key of keys) {
    if (reviews.length + checks.length + extra.length >= size) break;
    if (reviewed.has(key) || checkKeys.includes(key)) continue;
    const ex = build(key);
    if (ex && (input.only || !tracked.has(`${key}\0${ex.skill}`))) extra.push(ex);
  }
  for (const item of again) {
    if (reviews.length + checks.length + extra.length >= size) break;
    const ex = build(item.key, item);
    if (ex) extra.push(ex);
  }
  if (input.dueOnly) return spreadKinds([...reviews, ...checks]);
  const lesson = [...spreadKinds(reviews), ...spreadKinds(checks), ...spreadKinds(extra)];
  // Words never practised and without a card are shown first ("meet it"); three or more words
  // at step 1 get a match-pairs warm-up before the exercises. A grammar topic answer is not word
  // practice.
  const practised = new Set(input.answers.filter((a) => !a.fromTopic).map((a) => a.key));
  // A known check asks first: no meet card and no pairs to give its meaning away.
  const meets = [...new Set(lesson.map((ex) => ex.key))]
    .filter((key) => !sig.get(key)?.hasCard && !practised.has(key) && !checkKeys.includes(key))
    .flatMap((key) => meetCard(byKey.get(key)!) ?? []);
  const firstStep = lesson
    .filter((ex) => STEP_OF[ex.kind] === 1 && !ex.knownCheck)
    .map((ex) => byKey.get(ex.key)!);
  const warmUp = firstStep.length >= 3 ? pairsCard(firstStep, rng) : null;
  return [...meets, ...(warmUp ? [warmUp] : []), ...lesson];
}

/**
 * "Another example" after a right answer (VAR): the same word in another sentence, at the same
 * level: the same kind first, else another kind with a sentence, no harder step. null when the
 * word has no other sentence that fits.
 */
export function anotherExample(
  shown: Exercise,
  input: Omit<LessonInput, "size" | "only">,
  rng: Rng,
): Exercise | null {
  const word = input.words.find((w) => w.key === shown.key);
  const used = shown.prompt.sentence;
  if (!word || !used) return null;
  const rest = { ...word, sentences: word.sentences.filter((x) => x.text !== used) };
  if (rest.sentences.length === 0) return null;
  const step = STEP_OF[shown.kind];
  const fresh = (ex: Exercise | null): ex is Exercise =>
    !!ex && !!ex.prompt.sentence && ex.prompt.sentence !== used;
  const made = input.cannot?.(word.key).has(shown.kind)
    ? null
    : generate(shown.kind, forKind(rest, shown.kind, input.coverage), input.words, rng);
  const same = made && input.startDay === undefined ? withoutMetSentence(made) : made;
  const ex = fresh(same)
    ? same
    : switchedOn(candidates(rest, input.words, rng, input), input.avoid).find(
        (c) => fresh(c) && STEP_OF[c.kind] <= step && c.kind !== "use",
      );
  return ex ? withTopic(withExtraTile(withMetIn(ex, word))) : null;
}

/**
 * The missed exercise asked once more. It is a second go, so it stands for no card and no item of
 * the plan.
 */
export function sameAgain(missed: Exercise): Exercise {
  const again: Exercise = { ...missed, repeat: true };
  delete again.cardId;
  delete again.startsCard;
  delete again.planRefs;
  delete again.knownCheck;
  return again;
}

/**
 * The exercise for a missed word at the end of the lesson: one step easier and of another kind. A
 * word that has no other kind, such as "elk" with only its meaning to ask, gets the same one again.
 */
export function comeBack(
  missed: Exercise,
  input: Omit<LessonInput, "size" | "only">,
  rng: Rng,
): Exercise {
  const word = input.words.find((w) => w.key === missed.key);
  if (!word) return sameAgain(missed);
  const s = input.signals.find((x) => x.key === missed.key);
  const start = startOf(s);
  const all = candidates(word, input.words, rng, input);
  const ask: ChooseInput = {
    key: missed.key,
    state: word.state,
    hasCard: s?.hasCard ?? false,
    start,
    candidates: switchedOn(all, input.avoid),
    elo: replay(input.answers, new Map([[missed.key, start]])),
    answers: input.answers,
    cap: STEP_OF[missed.kind] - 1,
    // Not another one with speaking or listening: those are skipped without a microphone or a
    // voice, and "it comes back at the end" must hold.
    avoid: new Set([missed.kind, "say", "dictation", "listen-build"]),
  };
  const ex = chooseExercise(ask) ?? chooseExercise({ ...ask, candidates: all });
  return ex ? withTopic(withExtraTile(withMetIn(ex, word))) : sameAgain(missed);
}
