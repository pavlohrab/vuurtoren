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
  type DueEntry,
  FIRST_DAY_NEW_WORDS,
  FUNCTION_WORDS,
  LESSON_SIZE,
  LESSON_SIZES,
  MINUTES,
  MINUTES_DEFAULT,
  type Minutes,
  PACE_DAYS,
  STAGGER,
  type StopLevel,
  awayDays,
  byDue,
  creditOf,
  daySize,
  isIgnored,
  newWordRange,
  nextStudyDayStart,
  paceOf,
  paramsDecay,
  recallAt,
  ref,
  retrievability,
  studyDayStart,
} from "@app/core";
import type { GivenAnswer, NativeCardFacts, VuurtorenRepository, WordInfo } from "@app/db";
import { topicOrder } from "./topicOrder.js";
import type { LessonSize, Settings } from "./types.js";

const DAY_MS = 86_400_000;
const ignoredIn = (info: ReadonlyMap<string, WordInfo>, key: string): boolean =>
  isIgnored(key, (k) => info.get(k)?.state === "ignored");
const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];
/** A scheduled word of a lower level comes early only this far from due and from its last answer. */
const EARLY_FROM_DUE_MS = 14 * DAY_MS;
const EARLY_SINCE_ANSWER_MS = 5 * DAY_MS;
/** New words listed for a day; the biggest day holds 180 items. */
const NEW_LISTED = 200;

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
    fresh,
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

  // A check holds back what is due of its word. When the last list had it and it still waits, maybe
  // since nothing here can ask it, what is due goes first and the check waits for a day.
  const dueKeys = new Set([...cards, ...dueItems].map((e) => e.key));
  const checksNow = knownChecks.filter((k) => !(listed.has(ref.known(k)) && dueKeys.has(k)));

  const first = before === null && !ahead && started.length === 0;
  const minutes = minutesOf(o.settings);
  const pace = paceOf(await repo.paceDays(lang, day, PACE_DAYS));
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
  let early: DueEntry[] = [];
  if (first) {
    const story = (await orElse(async () => (await o.firstStory?.(stop)) ?? null, null)) ?? [];
    const open = new Set(words.stopAndAbove);
    const met = [...new Set(story)].filter((k) => open.has(k) && !FUNCTION_WORDS.has(k));
    level = [...new Set([...met.slice(0, FIRST_DAY_NEW_WORDS), ...words.stop])];
  } else if (words.savedLevel.length + level.length < size) {
    const taken = new Set([
      ...cards.map((c) => c.key),
      ...dueItems.map((i) => i.key),
      ...doneToday,
      ...checked,
    ]);
    early = await orElse(() => earlyWords({ ...o, started, items, info, taken, cardKeys }), []);
  }

  // A learner without starter words ("Not now") gets no tapped words (S5, S13).
  const tapped =
    words.tapped.length > 0 && starterLevelsHeld(await repo.nativeDecks(lang, day)).length > 0
      ? words.tapped
      : [];
  const last = [...words.fromAnki, ...tapped].slice(0, NEW_LISTED);

  // New cards that are no new word: the other side of a word you started, or a card without a word.
  // They come after what is due, a few a day. Without any new word they take the places of new
  // words. With new words and nothing due the words fill the day (S12), so these wait.
  const due = cards.length + dueItems.length;
  const noWords = [words.savedLevel, words.saved, level, early, last].every(
    (list) => list.length === 0,
  );
  if (first || due > 0 || noWords) {
    const { few, most } = newWordRange(minutes, size);
    const places = first
      ? FIRST_DAY_NEW_WORDS
      : noWords
        ? Math.max(few, Math.min(most, size - due))
        : few;
    const busy = new Set([
      ...doneToday,
      ...checked,
      ...cards.map((c) => c.key),
      ...early.map((e) => e.key),
    ]);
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
    lessonSize: lessonSizeOf(o.settings),
    cardKeys,
    cards,
    items: dueItems,
    knownChecks: checksNow,
    savedLevel: words.savedLevel,
    saved: words.saved,
    level: level.slice(0, NEW_LISTED),
    early,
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
  fresh: readonly { key: string | null }[];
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
  return { cards, items: onceWithCard(items, new Set(o.fresh.flatMap((c) => c.key ?? []))) };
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
  const [started, fresh, infos, items, dayCards, today, reviewed, moved] = await Promise.all([
    repo.nativeCardFacts(lang),
    repo.nativeFresh(lang),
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
    fresh,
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

/**
 * Of a word whose card waits, only the skill that came due first: its first answer starts the card,
 * and a card's review does all exercises of the word (S9), so the list would ask one and count more.
 */
function onceWithCard(due: readonly DueEntry[], waiting: ReadonlySet<string>): DueEntry[] {
  const first = new Map<string, DueEntry>();
  for (const e of due) {
    const had = first.get(e.key);
    if (!had || e.due < had.due || (e.due === had.due && e.ref < had.ref)) first.set(e.key, e);
  }
  return due.filter((e) => !waiting.has(e.key) || first.get(e.key) === e);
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
  for (const c of neverPracticed(o)) {
    const { key, state } = c;
    if (listed.has(key) || o.doneToday.has(key)) continue;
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
  return {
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
 * Words of lower levels on a schedule whose rung is under the one the stop's words goal asks: more
 * than 14 days from due and last answered more than 5 days ago, the furthest from due first.
 */
async function earlyWords(o: {
  repo: VuurtorenRepository;
  starterWords: PlanSources["starterWords"];
  lang: string;
  day: number;
  stop: StopLevel;
  started: readonly NativeCardFacts[];
  items: Awaited<ReturnType<VuurtorenRepository["practiceDue"]>>;
  info: ReadonlyMap<string, WordInfo>;
  /** Words the plan has already, or that were answered today. */
  taken: ReadonlySet<string>;
  cardKeys: ReadonlySet<string>;
}): Promise<DueEntry[]> {
  const goal = new Map(
    STAGGER[o.stop].filter((s) => s.level !== o.stop).map((s) => [s.level, s.rung]),
  );
  if (goal.size === 0) return [];
  const byRank = new Map<string, StopLevel>();
  for (const w of await orElse(async () => o.starterWords(), []))
    if (!byRank.has(starterKey(w)))
      byRank.set(starterKey(w), starterBand(starterLevelOfRank(w.rank)));
  const candidates = [
    ...o.started
      .filter((c) => !c.suspended && c.key !== null)
      .map((c) => {
        const deck = starterLevelOf(c.deck);
        const level = deck === null ? byRank.get(c.key!) : starterBand(deck);
        const { due, lastReview } = c.schedule!;
        return { ref: ref.card(c.id), key: c.key!, due, lastReview, level };
      }),
    ...o.items
      .filter((i) => !o.cardKeys.has(i.key))
      .map((i) => ({
        ref: ref.item(i.key, i.skill),
        key: i.key,
        due: i.due,
        lastReview: i.lastReview ?? 0,
        level: byRank.get(i.key),
      })),
  ].filter(
    (c) =>
      c.level !== undefined &&
      goal.has(c.level) &&
      c.due - o.day > EARLY_FROM_DUE_MS &&
      o.day - c.lastReview > EARLY_SINCE_ANSWER_MS &&
      !o.taken.has(c.key) &&
      !ignoredIn(o.info, c.key),
  );
  if (candidates.length === 0) return [];

  const startDay = await o.repo.startDay(o.lang);
  const keys = [...new Set(candidates.map((c) => c.key))];
  const [passed, before, marks] = await Promise.all([
    o.repo.passedRungs(o.lang, keys),
    o.repo.rungsBefore(o.lang, startDay, keys),
    o.repo.knownMarks(o.lang),
  ]);
  const marked = new Set(marks.map((m) => m.key));
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.due - a.due || (a.ref < b.ref ? -1 : 1))
    .filter((c) => {
      if (seen.has(c.key)) return false;
      seen.add(c.key);
      const known = o.info.get(c.key)?.state === "known";
      const rung = creditOf({
        passed: passed.get(c.key) ?? 0,
        before: before.get(c.key) ?? 0,
        marked: marked.has(c.key),
        cardKnown: known && o.cardKeys.has(c.key),
      });
      return rung < goal.get(c.level!)!;
    })
    .slice(0, NEW_LISTED)
    .map(({ ref: r, key, due }) => ({ ref: r, key, due }));
}

/** The study day that holds `now`. */
export const windowOf = (now: number) => ({
  day: studyDayStart(now),
  dayEnd: nextStudyDayStart(now),
});
