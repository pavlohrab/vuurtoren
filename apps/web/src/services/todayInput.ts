/** What the day's plan is made from (spec S5, S7, S9, S12 to S14), read from the database. */
import {
  STARTER_LEVELS,
  type StarterWord,
  starterBand,
  starterKey,
  starterKeys,
  starterLevelOf,
  starterLevelOfRank,
  starterLevelsHeld,
} from "@app/anki";
import {
  AWAY_DAYS,
  type CardSchedule,
  DEFAULT_FSRS_PARAMS,
  type DayPlan,
  type DayPlanInput,
  type ItemRef,
  type DueEntry,
  FIRST_DAY_NEW_WORDS,
  FUNCTION_WORDS,
  LESSON_SIZE,
  LESSON_SIZES,
  MINUTES,
  MINUTES_DEFAULT,
  type Minutes,
  OPEN_DAYS,
  PACE_DAYS,
  type Rung,
  type StopLevel,
  awayDays,
  byDue,
  cardPaceOf,
  daySize,
  goalAsks,
  isIgnored,
  newWordRange,
  nextStudyDayStart,
  paceOf,
  paramsDecay,
  recallAt,
  parseRef,
  ref,
  retrievability,
  studyDayStart,
} from "@app/core";
import type {
  GivenAnswer,
  NativeCardFacts,
  Remembered,
  VuurtorenRepository,
  WordInfo,
} from "@app/db";
import { topicOrder } from "./topicOrder.js";
import type { LessonSize, Settings } from "./types.js";

const DAY_MS = 86_400_000;
const ignoredIn = (info: ReadonlyMap<string, WordInfo>, key: string): boolean =>
  isIgnored(key, (k) => info.get(k)?.state === "ignored");
const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];
/** A word that is not due has no sentence for this long after its last one. */
const SENTENCE_GAP_MS = 2 * DAY_MS;
/** New words listed for a day; the biggest day holds 180 items. */
const NEW_LISTED = 200;
/** More words than the places for sentences of the longest day: 45 minutes hold 180 of 15 seconds. */
const SPARE_ENOUGH = 200;
/** Words that are counted together, and words whose right days are read together. */
const SPARE_AT_ONCE = 400;
const SPARE_READ = 2 * SPARE_AT_ONCE;

/** What a plan has read by the time its topics are counted. */
export interface PlanRead {
  /** The cards that were answered. */
  cards: readonly NativeCardFacts[];
  words: readonly WordInfo[];
  stop: StopLevel;
  /** The database in the turn of the plan, for the count's own reads. */
  repo?: VuurtorenRepository;
}

export interface PlanSources {
  repo: VuurtorenRepository;
  /** Sentences of a topic not seen lately, read on the device. */
  freshCount: (topicId: string, read?: PlanRead) => Promise<number>;
  starterWords: () => Promise<readonly StarterWord[]>;
  /** The words of the learner's first story in the order of the text, or null. */
  firstStory?: ((stop: StopLevel) => Promise<readonly string[] | null>) | undefined;
}

/** The words on the common-word list of a stop, and their second meanings. */
export async function levelKeys(
  starterWords: PlanSources["starterWords"],
  stop: StopLevel,
): Promise<ReadonlySet<string>> {
  const all = await orElse(async () => starterWords(), []);
  return new Set(
    all.filter((w) => starterBand(starterLevelOfRank(w.rank)) === stop).flatMap(starterKeys),
  );
}

/** What `read` gives, or `otherwise` when it fails: Today always has a list. */
export async function orElse<T>(read: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    console.warn("Today goes on without a source:", e);
    return otherwise;
  }
}

export const minutesOf = (s: Settings): Minutes =>
  MINUTES.find((m) => m === s.minutesPerDay) ?? MINUTES_DEFAULT;
export const lessonSizeOf = (s: Settings): LessonSize =>
  LESSON_SIZES.find((n) => n === s.lessonSize) ?? LESSON_SIZE;
/** The lesson size a day is judged by. A setting changed since takes no day away (S30). */
export const lessonSizeOn = (plan: Pick<DayPlan, "lessonSize">, s: Settings): number =>
  Math.min(plan.lessonSize ?? Infinity, lessonSizeOf(s));

export async function dayPlanInput(
  o: PlanSources & {
    lang: string;
    /** The plan's window. All times are read against `day`, so a remade plan is the same. */
    day: number;
    dayEnd: number;
    now: number;
    stop: StopLevel;
    /** The starter level new words start from (S39). */
    starterFrom: number;
    settings: Settings;
  },
): Promise<DayPlanInput> {
  const { repo, lang, day, dayEnd, stop } = o;
  const [
    started,
    fresh,
    infos,
    items,
    dayCards,
    { latest, before },
    today,
    reviewed,
    lastPlan,
    marks,
    startDay,
  ] = await Promise.all([
    repo.nativeCardFacts(lang),
    repo.nativeFresh(lang),
    repo.words(lang, { statesOnly: true }),
    repo.practiceDue(lang),
    repo.nativeDayPlan(lang, day, day),
    lastActive(repo, lang, day),
    repo.answersBetween(lang, day, dayEnd),
    repo.reviewedCardIds(lang, day, dayEnd),
    repo.lastPlansBefore(lang, day, 1),
    repo.knownMarks(lang),
    repo.startDay(lang),
  ]);
  const info = new Map(infos.map((w) => [w.key, w]));
  const ignored = (key: string) => ignoredIn(info, key);
  const cardById = new Map(started.map((c) => [c.id, c]));
  /** Words whose card was answered: their practice items are retired (S9). */
  const cardKeys = new Set(started.flatMap((c) => (c.key ? [c.key] : [])));
  const doneToday = answeredWords({ today, reviewed, started, day, dayEnd });

  const listed = new Set(lastPlan.flatMap((p) => p.steps.flatMap((s) => s.items)));
  const knownChecks = waitingChecks({
    marks: marks.filter((m) => !ignored(m.key)),
    startDay,
    day,
    items,
    started,
    doneToday,
    listed,
  });
  const checked = new Set(knownChecks);

  // A clock set ahead leaves an activity after now: it reads as one of today.
  const ahead = latest !== null && latest > o.now;
  const days = ahead ? 0 : awayDays(before, day);
  const away = days >= AWAY_DAYS ? { days } : null;

  const decay = paramsDecay((await repo.fsrsParams(lang))?.params ?? DEFAULT_FSRS_PARAMS);
  const { cards, items: dueItems } = dueEntries({
    day,
    dayEnd,
    cardIds: dayCards.ids,
    cardById,
    items,
    info,
    ...(away
      ? {
          recall: {
            card: ({ lastReview, stability }) =>
              retrievability((day - lastReview) / DAY_MS, stability, decay),
            item: (i) => recallAt(i, day),
          },
        }
      : {}),
  });

  const passed = passedOver(lastPlan[0], cardById, lastAnswers(items, started));

  // A check holds back what is due of its word. When the last list had it and it still waits, maybe
  // since nothing here can ask it, what is due goes first and the check waits for a day.
  const dueKeys = new Set([...cards, ...dueItems].map((e) => e.key));
  const checksNow = knownChecks.filter((k) => !(listed.has(ref.known(k)) && dueKeys.has(k)));

  // Without this read the day has no sentences, and its flashcards and grammar as ever.
  const able = await orElse(
    () =>
      ableWords({
        ...{ repo, lang, day, stop, started, items, info, startDay },
        due: dueKeys,
        checked: new Set(knownChecks),
        starterWords: o.starterWords,
      }),
    { due: new Set<string>(), spare: 0 },
  );

  const first = before === null && !ahead && started.length === 0;
  const minutes = minutesOf(o.settings);
  const [exerciseDays, cardDays, looked] = await Promise.all([
    repo.paceDays(lang, day, PACE_DAYS),
    repo.cardPaceDays(lang, day, PACE_DAYS),
    lookedUpInLesson(repo, lang, started, dayEnd),
  ]);
  const pace = paceOf(exerciseDays);
  const size = daySize(minutes, pace);

  const practiced = new Set(items.map((i) => i.key));
  const { starterFrom } = o;
  const words = newWordLists({
    fresh,
    info,
    practiced,
    cardKeys,
    doneToday,
    stop,
    starterFrom,
    ofLevel: await levelKeys(o.starterWords, stop),
  });
  let level = [...words.stop, ...words.lower];
  if (first) {
    const story = (await orElse(async () => (await o.firstStory?.(stop)) ?? null, null)) ?? [];
    const open = new Set(words.stopAndAbove);
    const met = [...new Set(story)].filter((k) => open.has(k) && !FUNCTION_WORDS.has(k));
    level = [...new Set([...met.slice(0, FIRST_DAY_NEW_WORDS), ...words.stop])];
  }

  // A learner without starter words ("Not now") gets no tapped words (S5, S13).
  // A card read already tells it for most; the decks also have starter cards that are all on hold.
  const hasStarter = async () =>
    [...started, ...fresh].some((c) => starterLevelOf(c.deck) !== null) ||
    starterLevelsHeld(await repo.nativeDecks(lang, day)).length > 0;
  const tapped = words.tapped.length > 0 && (await hasStarter()) ? words.tapped : [];
  level = level.slice(0, NEW_LISTED);
  const last = [...words.fromAnki, ...tapped].slice(0, NEW_LISTED);
  // A word looked up in a lesson comes in any case: from the end of a list, or from a higher level.
  const inLists = new Set([...words.savedLevel, ...words.saved, ...level, ...last]);
  const lookedNew = [...looked].filter((k) => words.all.has(k) && !inLists.has(k));
  last.push(...lookedNew.slice(0, NEW_LISTED));

  // New cards that are no new word: the other side of a word you started, or a card without a word.
  // They come after what is due, a few a day. Without any new word they take the places of new
  // words. With new words and nothing due the words fill the day (S12), so these wait.
  const due = cards.length + dueItems.length;
  const noWords = [words.savedLevel, words.saved, level, last].every((list) => list.length === 0);
  if (first || due > 0 || noWords) {
    const { few, most } = newWordRange(minutes, size);
    const places = first
      ? FIRST_DAY_NEW_WORDS
      : noWords
        ? Math.max(few, Math.min(most, size - due))
        : few;
    const busy = new Set([...doneToday, ...checked, ...cards.map((c) => c.key)]);
    const others = fresh.filter((c) => {
      if (c.key === null) return true;
      if (!cardKeys.has(c.key) || busy.has(c.key) || ignored(c.key)) return false;
      busy.add(c.key);
      return true;
    });
    for (const c of others.slice(0, places))
      cards.push({ ref: ref.card(c.id), key: c.key ?? "", due: dayEnd });
  }

  const { order, allMastered } = await topicOrder(repo, lang, stop, day);
  const read: PlanRead = { cards: started, words: infos, stop, repo };
  const topics = await Promise.all(
    // All asked together: the count reads the log once for them all.
    order.map(async (topic) => ({
      topic,
      fresh: await orElse(() => o.freshCount(topic, read), 0),
    })),
  );

  return {
    day,
    dayEnd,
    stop,
    first,
    minutes,
    pace,
    cardPace: cardPaceOf(cardDays),
    able,
    looked: [...looked],
    lessonSize: lessonSizeOf(o.settings),
    cardKeys,
    cards,
    items: dueItems.map((e) => (passed.has(e.ref) ? { ...e, passed: true as const } : e)),
    knownChecks: checksNow,
    savedLevel: words.savedLevel,
    saved: words.saved,
    level,
    tapped: last,
    grammar: { topics, allMastered, saved: lastPlan[0]?.grammarSaved ?? 0 },
    away,
  };
}

/** The last activity, and the last one before `day`. */
async function lastActive(repo: VuurtorenRepository, lang: string, day: number) {
  const latest = await repo.lastActiveAt(lang);
  const before = latest === null || latest < day ? latest : await repo.lastActiveAt(lang, day);
  return { latest, before };
}

/**
 * A mark "I know it" of since the start day, with no answer to the word after it: its check still
 * waits (S20). `answered` has the last answer of each word, in an exercise or on a card.
 */
export const checkWaits = (
  { key, at }: { key: string; at: number },
  startDay: number,
  answered: ReadonlyMap<string, number>,
): boolean => at >= startDay && (answered.get(key) ?? 0) <= at;

/** The last answer of each word, in an exercise or on a card. */
export function lastAnswers(
  items: readonly { key: string; lastReview?: number | undefined }[],
  started: readonly NativeCardFacts[],
): Map<string, number> {
  const answered = new Map<string, number>();
  const note = (key: string, at: number) => answered.set(key, Math.max(at, answered.get(key) ?? 0));
  for (const i of items) note(i.key, i.lastReview ?? 0);
  // The mark's own schedule of a card is not later than the mark.
  for (const c of started) if (c.key) note(c.key, c.schedule?.lastReview ?? 0);
  return answered;
}

/**
 * The practiced words that the last list had and that no flashcard could ask: they have no answer
 * since, while a due word after them has one, or the list's last word. They would hold their places
 * every day.
 */
function passedOver(
  last: DayPlan | undefined,
  cardById: ReadonlyMap<number, NativeCardFacts>,
  answered: ReadonlyMap<string, number>,
): Set<ItemRef> {
  const items = last?.steps.find((s) => s.kind === "words")?.items ?? [];
  const did = (r: ItemRef) => {
    const p = parseRef(r);
    const key = p.type === "c" ? cardById.get(p.cardId)?.key : "key" in p ? p.key : null;
    return (answered.get(key ?? "") ?? 0) >= last!.day;
  };
  // Review asks new words between the due ones, so of those only the last one tells.
  const end = items.findLastIndex((r, i) => (/^[cx]:/.test(r) || i === items.length - 1) && did(r));
  return new Set(items.slice(0, Math.max(0, end)).filter((r) => r.startsWith("x:") && !did(r)));
}

/** Words answered in the day already, here or in Anki; a plan holds what is still to do. */
function answeredWords(o: {
  today: readonly GivenAnswer[];
  /** The cards answered in the day. */
  reviewed: readonly number[];
  started: readonly NativeCardFacts[];
  day: number;
  dayEnd: number;
}): Set<string> {
  const reviewed = new Set(o.reviewed);
  return new Set([
    ...o.today.filter((a) => !a.fromTopic).map((a) => a.key),
    ...o.started.flatMap(({ id, key, schedule }) => {
      const at = schedule?.lastReview ?? -Infinity;
      return key && (reviewed.has(id) || (at >= o.day && at < o.dayEnd)) ? [key] : [];
    }),
  ]);
}

type DueItem = Awaited<ReturnType<VuurtorenRepository["practiceDue"]>>[number];

/** The cards and the practice items that are due in the day, without ignored words. */
function dueEntries(o: {
  day: number;
  dayEnd: number;
  /** The due cards, without those that wait for another card of their word. */
  cardIds: readonly number[];
  /** The cards that were answered. */
  cardById: ReadonlyMap<number, NativeCardFacts>;
  items: readonly DueItem[];
  info: ReadonlyMap<string, WordInfo>;
  /** The chance that the learner still knows it, for a day back. */
  recall?: { card: (s: CardSchedule) => number; item: (i: DueItem) => number };
}): { cards: DueEntry[]; items: DueEntry[] } {
  const { day, dayEnd, recall } = o;
  const cardKeys = new Set([...o.cardById.values()].flatMap((c) => c.key ?? []));
  const cards = o.cardIds.flatMap((id): DueEntry[] => {
    const c = o.cardById.get(id);
    if (!c?.schedule || (c.key !== null && ignoredIn(o.info, c.key))) return [];
    const more = recall ? { recall: recall.card(c.schedule) } : {};
    return [{ ref: ref.card(id), key: c.key ?? "", due: c.schedule.due, ...more }];
  });
  const items = o.items
    .filter(
      (i) =>
        i.due < dayEnd &&
        (i.lastReview ?? 0) < day &&
        !cardKeys.has(i.key) &&
        !ignoredIn(o.info, i.key),
    )
    .map((i): DueEntry => ({
      ref: ref.item(i.key, i.skill),
      key: i.key,
      due: i.due,
      ...(recall ? { recall: recall.item(i) } : {}),
    }));
  return { cards, items: oncePerWord(items) };
}

/**
 * The words that are due in the day and were not answered or moved in it, the earliest due first
 * (S28b). Each word is there once, with what of it came due first. A card without a word is for
 * Review and is not in it.
 */
export async function dueWordsLeft(
  repo: VuurtorenRepository,
  lang: string,
  { day, dayEnd }: Pick<DayPlan, "day" | "dayEnd">,
): Promise<DueEntry[]> {
  const [started, infos, items, dayCards, today, reviewed, moved] = await Promise.all([
    repo.nativeCardFacts(lang),
    repo.words(lang, { statesOnly: true }),
    repo.practiceDue(lang),
    repo.nativeDayPlan(lang, day, day),
    repo.answersBetween(lang, day, dayEnd),
    repo.reviewedCardIds(lang, day, dayEnd),
    repo.wordsMoved(lang, day, dayEnd),
  ]);
  const due = dueEntries({
    day,
    dayEnd,
    cardIds: dayCards.ids,
    cardById: new Map(started.map((c) => [c.id, c])),
    items,
    info: new Map(infos.map((w) => [w.key, w])),
  });
  const taken = new Set([
    "",
    ...answeredWords({ today, reviewed, started, day, dayEnd }),
    ...moved,
  ]);
  return [...due.cards, ...due.items].sort(byDue).filter(({ key }) => {
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

/** Of each word only the skill that came due first: a word is one flashcard, whatever is due of it. */
function oncePerWord(due: readonly DueEntry[]): DueEntry[] {
  const first = new Map<string, DueEntry>();
  for (const e of due) {
    const had = first.get(e.key);
    if (!had || byDue(e, had) < 0) first.set(e.key, e);
  }
  return due.filter((e) => first.get(e.key) === e);
}

/**
 * The words marked I know it that wait for their check (S20), oldest mark first: marked on or after
 * the start day and before this day, and not answered since, in an exercise or on a card. A check
 * that the last plan listed and that still waits goes behind the others: a word that cannot be
 * asked would hold its place every day.
 */
function waitingChecks(o: {
  /** Oldest first, ties by key. */
  marks: readonly { key: string; at: number }[];
  startDay: number | null;
  day: number;
  items: Awaited<ReturnType<VuurtorenRepository["practiceDue"]>>;
  started: readonly NativeCardFacts[];
  doneToday: ReadonlySet<string>;
  /** The refs of the last day's plan. */
  listed: ReadonlySet<string>;
}): string[] {
  const { startDay, day } = o;
  if (startDay === null) return [];
  const answered = lastAnswers(o.items, o.started);
  const waiting = o.marks.filter(
    (m) => m.at < day && checkWaits(m, startDay, answered) && !o.doneToday.has(m.key),
  );
  const last = (m: { key: string }) => Number(o.listed.has(ref.known(m.key)));
  return waiting.sort((a, b) => last(a) - last(b)).map((m) => m.key);
}

/** What tells which cards are of words never practiced. */
export interface NewCards {
  /** By position: saved words first, the newest one lowest, then the starter words by rank. */
  fresh: readonly { key: string | null; deck: string; position: number }[];
  info: ReadonlyMap<string, WordInfo>;
  practiced: ReadonlySet<string>;
  cardKeys: ReadonlySet<string>;
}

/** The cards of words never practiced, known or ignored, by the whole key: a meaning is its own. */
function neverPracticed({ fresh, info, practiced, cardKeys }: NewCards) {
  return fresh.flatMap(({ key, deck, position }) => {
    if (key === null || practiced.has(key) || cardKeys.has(key)) return [];
    const state = info.get(key)?.state;
    if (state === "known" || ignoredIn(info, key)) return [];
    return [{ key, deck, state, saved: position < 0 }];
  });
}

/** The cards never answered, with what tells which of them are new words. */
async function readNewCards(repo: VuurtorenRepository, lang: string): Promise<NewCards> {
  const [fresh, infos, items, started] = await Promise.all([
    repo.nativeFresh(lang),
    repo.words(lang, { statesOnly: true }),
    repo.practiceDue(lang),
    repo.nativeCardFacts(lang),
  ]);
  return {
    fresh,
    info: new Map(infos.map((w) => [w.key, w])),
    practiced: new Set(items.map((i) => i.key)),
    cardKeys: new Set(started.flatMap((c) => (c.key ? [c.key] : []))),
  };
}

/** The words saved while reading and never practiced, as the day's list takes them (S13). */
export async function savedWords(repo: VuurtorenRepository, lang: string): Promise<Set<string>> {
  const cards = await readNewCards(repo, lang);
  const saved = cards.fresh.filter((c) => c.position < 0);
  return new Set(neverPracticed({ ...cards, fresh: saved }).map((c) => c.key));
}

/**
 * The words with a card that were never practiced, in the order the day's list takes them (S13):
 * saved words of the stop's list, the other saved words, the stop's words, those of lower levels,
 * and words from Anki. A word that was only tapped has no card, so it is not one of them.
 */
export function newWordOrder(
  o: NewCards & { stop: StopLevel; starterFrom: number; ofLevel: ReadonlySet<string> },
): string[] {
  const { savedLevel, saved, stop, lower, fromAnki } = newWordLists({ ...o, doneToday: new Set() });
  return [...savedLevel, ...saved, ...stop, ...lower, ...fromAnki];
}

/**
 * The learner has the starter words of every level of the stop, the day's list finds no word
 * among them that was never practiced, and none of them waits among the saved words (S38).
 */
export async function stopListUsedUp(
  repo: VuurtorenRepository,
  lang: string,
  stop: StopLevel,
  day: number,
): Promise<boolean> {
  const [cards, decks] = await Promise.all([readNewCards(repo, lang), repo.nativeDecks(lang, day)]);
  const held = new Set(starterLevelsHeld(decks));
  const levels = Array.from({ length: STARTER_LEVELS }, (_, i) => i + 1);
  if (levels.some((l) => starterBand(l) === stop && !held.has(l))) return false;
  const none = new Set<string>();
  const lists = newWordLists({ ...cards, doneToday: none, stop, starterFrom: 1, ofLevel: none });
  if (lists.stop.length > 0) return false;
  const fresh = neverPracticed(cards);
  const waiting = new Set(fresh.filter((c) => c.saved).map((c) => c.key));
  return !fresh.some((c) => {
    const level = starterLevelOf(c.deck);
    return level !== null && starterBand(level) === stop && waiting.has(c.key);
  });
}

/** The words never practiced, by where they come from; no word is in two lists (S13). */
function newWordLists(
  o: NewCards & {
    doneToday: ReadonlySet<string>;
    stop: StopLevel;
    starterFrom: number;
    /** `levelKeys` of the stop. */
    ofLevel: ReadonlySet<string>;
  },
) {
  const listed = new Set<string>();
  const at = STOPS.indexOf(o.stop);
  const savedLevel: string[] = [];
  const saved: string[] = [];
  const bands = new Map<StopLevel, string[]>(STOPS.map((s) => [s, []]));
  const fromAnki: string[] = [];
  /** The stop's words of levels under the chosen one. */
  const under: string[] = [];
  const all = new Set<string>();
  for (const c of neverPracticed(o)) {
    const { key, state } = c;
    if (listed.has(key) || o.doneToday.has(key)) continue;
    all.add(key);
    const starter = starterLevelOf(c.deck);
    // A word the learner saved counts as "learning" from the start, before its first answer.
    if (c.saved) (o.ofLevel.has(key) ? savedLevel : saved).push(key);
    else if (state === "learning" && starter !== null) continue;
    else if (starter !== null) {
      const band = starterBand(starter);
      (band === o.stop && starter < o.starterFrom ? under : bands.get(band)!).push(key);
    } else fromAnki.push(key);
    listed.add(key);
  }
  const tapped = [...o.info.values()]
    .filter(
      (w) =>
        w.lookups > 0 &&
        (w.state === "seen" || w.state === "unknown") &&
        w.noteIds.length === 0 &&
        !listed.has(w.key) &&
        !ignoredIn(o.info, w.key) &&
        !o.practiced.has(w.key) &&
        !o.doneToday.has(w.key),
    )
    .sort((a, b) => (b.lastLookupAt ?? 0) - (a.lastLookupAt ?? 0) || (a.key < b.key ? -1 : 1))
    .map((w) => w.key);
  for (const key of tapped) all.add(key);
  return {
    /** Every new word, also one of a higher level, which is in no list here. */
    all,
    savedLevel,
    saved,
    stop: [...bands.get(o.stop)!, ...under],
    lower: STOPS.slice(0, at).flatMap((s) => bands.get(s)!),
    stopAndAbove: STOPS.slice(at).flatMap((s) => bands.get(s)!),
    fromAnki,
    tapped,
  };
}

/**
 * The words looked up in a lesson (301), the last one first, whose card had no answer since. A word
 * without a card is one of them until it has one that is answered. A lookup at `dayEnd` or later is
 * from when the clock of a device was ahead: no answer would come after it.
 */
export async function lookedUpInLesson(
  repo: VuurtorenRepository,
  lang: string,
  started: readonly NativeCardFacts[],
  dayEnd: number,
): Promise<Set<string>> {
  const answered = lastAnswers([], started);
  const open = [...(await repo.lessonLookups(lang))].filter(
    ([key, at]) => at < dayEnd && (answered.get(key) ?? 0) < at,
  );
  return new Set(open.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([key]) => key));
}

/** The words ready for a sentence (300): remembered on two study days, and not forgotten today. */
export const readyWords = (remembered: ReadonlyMap<string, Remembered>, day: number): Set<string> =>
  new Set(
    [...remembered].flatMap(([key, r]) =>
      r.rightDays >= OPEN_DAYS && (r.again === null || r.again < day) ? [key] : [],
    ),
  );

interface AbleRead {
  repo: VuurtorenRepository;
  starterWords: PlanSources["starterWords"];
  lang: string;
  day: number;
  stop: StopLevel;
  started: readonly NativeCardFacts[];
  items: readonly DueItem[];
  info: ReadonlyMap<string, WordInfo>;
  startDay: number | null;
  /** Words with a card or an exercise that is due in the day. */
  due: ReadonlySet<string>;
  /** Words marked I know it that wait for their check. */
  checked: ReadonlySet<string>;
}

/**
 * Which words can have a sentence: the due ones that were remembered on a day before, and how many
 * are ready for one without being due.
 */
async function ableWords(o: AbleRead): Promise<{ due: Set<string>; spare: number }> {
  const remembered = await o.repo.remembered(o.lang);
  const due = [...o.due].filter((key) => (remembered.get(key)?.rightDays ?? 0) > 0);
  const spare = await spareWords({ ...o, remembered, enough: SPARE_ENOUGH });
  return { due: new Set(due), spare: spare.length };
}

/** A word that can have a sentence, with what its place among the others goes by. */
export interface SentenceWord {
  key: string;
  /** The goal asks it a step further (179). */
  early: boolean;
  /** It was remembered today. */
  today: boolean;
  /** Its next step had one right day already. */
  begun: boolean;
}

/**
 * The ready words that can have a sentence without being due, in no order. The last sentence of each
 * was right and more than two days ago, and it has not passed Write. A word that the goal asks a step
 * further (179) is `early`, and its last sentence may have been wrong. One remembered today only has
 * to be without a sentence today.
 */
export async function spareWords(
  o: AbleRead & {
    remembered: ReadonlyMap<string, Remembered>;
    /** To count them: stop looking when there are this many, and do not say which are `early`. */
    enough?: number;
  },
): Promise<SentenceWord[]> {
  /** The words with a card that is not on hold, with the level of its starter deck. */
  const decks = new Map<string, StopLevel | null>();
  for (const c of o.started) {
    if (c.suspended || c.key === null) continue;
    const level = starterLevelOf(c.deck);
    if (level !== null || !decks.has(c.key))
      decks.set(c.key, level === null ? null : starterBand(level));
  }
  const asked = lastAnswers(o.items, []);
  const keys = [...readyWords(o.remembered, o.day)].filter((key) => {
    if (!decks.has(key) || o.due.has(key) || o.checked.has(key) || ignoredIn(o.info, key))
      return false;
    const today = o.remembered.get(key)!.lastAt >= o.day;
    return (asked.get(key) ?? -Infinity) < o.day - (today ? 0 : SENTENCE_GAP_MS);
  });
  if (keys.length === 0) return [];

  const starter = await orElse(async () => o.starterWords(), []);
  const byRank = new Map<string, StopLevel>();
  for (const w of starter)
    if (!byRank.has(starterKey(w)))
      byRank.set(starterKey(w), starterBand(starterLevelOfRank(w.rank)));
  const further = (key: string, rung: Rung) =>
    goalAsks({ stop: o.stop, level: decks.get(key) ?? byRank.get(key) ?? null, rung });
  const { enough = Infinity } = o;
  const words: (Omit<SentenceWord, "early"> & { rung: Rung; ready: boolean })[] = [];
  let ready = 0;
  let rungs: Awaited<ReturnType<VuurtorenRepository["rungDays"]>> = new Map();
  for (let i = 0; i < keys.length && ready < enough; i += SPARE_AT_ONCE) {
    if (i % SPARE_READ === 0) rungs = await o.repo.rungDays(o.lang, keys.slice(i, i + SPARE_READ));
    for (const key of keys.slice(i, i + SPARE_AT_ONCE)) {
      const days = rungs.get(key) ?? [];
      const passed = days.filter((r) => r.rightDays >= OPEN_DAYS).map((r) => r.rung);
      // Two remembered days are Understand.
      const rung = Math.max(1, ...passed) as Rung;
      const rightOn = Math.max(...days.map((r) => r.lastDay));
      const last = asked.get(key);
      const wasRight = last === undefined || last < nextStudyDayStart(rightOn);
      const today = o.remembered.get(key)!.lastAt >= o.day;
      const begun = days.some((r) => r.rung === rung + 1 && r.rightDays > 0);
      const word = { key, rung, today, begun, ready: today || (rung < 3 && wasRight) };
      words.push(word);
      if (word.ready) ready++;
    }
  }
  // The goal also counts the rung a word had before the start day, on one right answer. A long read:
  // a count asks it only while it needs more words, and only of those that are not in it yet.
  const asks =
    ready < enough
      ? words
          .filter((w) => !(w.ready && enough < Infinity) && further(w.key, w.rung))
          .map((w) => w.key)
      : [];
  const before = asks.length > 0 ? await o.repo.rungsBefore(o.lang, o.startDay, asks) : null;
  const goal = new Set(
    asks.filter((key) => further(key, Math.max(1, before?.get(key) ?? 0) as Rung)),
  );
  return words.flatMap(({ key, today, begun, ready }) => {
    const early = goal.has(key);
    return early || ready ? [{ key, early, today, begun }] : [];
  });
}

/** The study day that holds `now`. */
export const windowOf = (now: number) => ({
  day: studyDayStart(now),
  dayEnd: nextStudyDayStart(now),
});
