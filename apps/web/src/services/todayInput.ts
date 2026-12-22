/** What the day's plan is made from (spec S5, S7, S9, S12 to S14), read from the database. */
import {
  type StarterWord,
  starterBand,
  starterKey,
  starterLevelOf,
  starterLevelOfRank,
  starterLevelsHeld,
} from "@app/anki";
import {
  AWAY_DAYS,
  DEFAULT_FSRS_PARAMS,
  type DayPlanInput,
  type DueEntry,
  type EloAnswer,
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
  creditRung,
  daySize,
  grammarTopicOrder,
  newWordRange,
  nextStudyDayStart,
  paceOf,
  paramsDecay,
  recallAt,
  ref,
  retrievability,
  studyDayStart,
  topicScore,
} from "@app/core";
import type { GivenAnswer, NativeCardFacts, VuurtorenRepository, WordInfo } from "@app/db";
import { practicableTopics } from "./grammarLevels.js";
import { toEloAnswers } from "./lessonSignals.js";
import { KNOWN_KINDS } from "./livePractice.js";
import type { LessonSize, Settings } from "./types.js";

const DAY_MS = 86_400_000;
const STOPS: readonly StopLevel[] = ["A1", "A2", "B1", "B2"];
/** An answer counts at most this long for the pace. */
const ANSWER_MAX_MS = 60_000;
/** A scheduled word of a lower level comes early only this far from due and from its last answer. */
const EARLY_FROM_DUE_MS = 14 * DAY_MS;
const EARLY_SINCE_ANSWER_MS = 5 * DAY_MS;
/** New words listed for a day; the biggest day holds 180 items. */
const NEW_LISTED = 200;

export interface PlanSources {
  repo: VuurtorenRepository;
  /** Sentences of a topic not seen lately, read on the device. */
  freshCount: (topicId: string) => Promise<number>;
  starterWords: () => Promise<readonly StarterWord[]>;
  /** The words of the learner's first story in the order of the text, or null. */
  firstStory?: ((stop: StopLevel) => Promise<readonly string[] | null>) | undefined;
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

/** The topics the day's grammar may take, best first. */
export async function topicOrder(
  repo: VuurtorenRepository,
  lang: string,
  stop: StopLevel,
  day: number,
): Promise<{ order: string[]; allMastered: boolean }> {
  const answers = new Map<string, { correct: boolean; at: number }[]>();
  for (const a of await repo.topicAnswers(lang)) {
    const list = answers.get(a.topic);
    if (list) list.push(a);
    else answers.set(a.topic, [a]);
  }
  const topics = practicableTopics(stop).map((id) => ({
    id,
    practicable: true,
    score: topicScore(answers.get(id) ?? [], day),
  }));
  return {
    order: grammarTopicOrder(topics, day),
    allMastered: topics.every((t) => t.score.state === "mastered"),
  };
}

/** Answer time and items of each of the last study days with answers. */
async function paceDays(repo: VuurtorenRepository, lang: string, day: number) {
  const days = await repo.answerDays(lang, day, PACE_DAYS);
  if (days.length === 0) return [];
  const byDay = new Map(days.map((d) => [d, { ms: 0, done: new Set<string>() }]));
  const answers = await repo.answersBetween(lang, days.at(-1)!, day);
  for (const [i, a] of answers.entries()) {
    const d = byDay.get(studyDayStart(a.at));
    if (!d) continue;
    d.ms += Math.min(ANSWER_MAX_MS, Math.max(0, a.ms));
    for (const item of itemsOfAnswer(a, i)) d.done.add(item);
  }
  return days.map((d) => ({ ms: byDay.get(d)!.ms, items: byDay.get(d)!.done.size }));
}

/** A word in one skill is one item however often it was answered; a grammar exercise is one each. */
const itemsOfAnswer = (a: GivenAnswer, i: number): string[] =>
  a.fromTopic ? (a.planRefs ?? [`answer ${i}`]) : [`${a.key}\u0000${a.skill}`];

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
  const [started, fresh, infos, items, dayCards, latest, before, today, reviewed, lastPlan] =
    await Promise.all([
      repo.nativeCardFacts(lang),
      repo.nativeFresh(lang),
      repo.words(lang, { statesOnly: true }),
      repo.practiceItems(lang),
      repo.nativeDayPlan(lang, day, day),
      repo.lastActiveAt(lang),
      repo.lastActiveAt(lang, day),
      repo.answersBetween(lang, day, dayEnd),
      repo.reviewedCardIds(lang, day, dayEnd),
      repo.lastPlansBefore(lang, day, 1),
    ]);
  const info = new Map(infos.map((w) => [w.key, w]));
  const ignored = (key: string | null) => key !== null && info.get(key)?.state === "ignored";
  const cardById = new Map(started.map((c) => [c.id, c]));
  /** Words whose card was answered: their practice items are retired (S9). */
  const cardKeys = new Set(started.flatMap((c) => (c.key ? [c.key] : [])));
  /** Words answered today already; the plan holds what is still to do. */
  const doneToday = new Set([
    ...today.filter((a) => !a.fromTopic).map((a) => a.key),
    ...reviewed.flatMap((id) => cardById.get(id)?.key ?? []),
  ]);

  // A clock set ahead leaves an activity after now: it reads as one of today.
  const ahead = latest !== null && latest > o.now;
  const days = ahead ? 0 : awayDays(before, day);
  const away = days >= AWAY_DAYS ? { days } : null;

  const decay = paramsDecay((await repo.fsrsParams(lang))?.params ?? DEFAULT_FSRS_PARAMS);
  const cards: DueEntry[] = dayCards.ids.flatMap((id) => {
    const c = cardById.get(id);
    if (!c?.schedule || ignored(c.key)) return [];
    const { due, lastReview, stability } = c.schedule;
    const recall = () => retrievability((day - lastReview) / DAY_MS, stability, decay);
    return [{ ref: ref.card(id), key: c.key ?? "", due, ...(away ? { recall: recall() } : {}) }];
  });
  const dueItems: DueEntry[] = items
    .filter(
      (i) => i.due < dayEnd && (i.lastReview ?? 0) < day && !cardKeys.has(i.key) && !ignored(i.key),
    )
    .map((i) => ({
      ref: ref.item(i.key, i.skill),
      key: i.key,
      due: i.due,
      ...(away ? { recall: recallAt(i, day) } : {}),
    }));

  const first = before === null && !ahead && started.length === 0;
  const minutes = minutesOf(o.settings);
  const pace = paceOf(await paceDays(repo, lang, day));
  const size = daySize(minutes, pace);

  const practiced = new Set(items.map((i) => i.key));
  const { starterFrom } = o;
  const words = newWordLists({ fresh, info, practiced, cardKeys, doneToday, stop, starterFrom });
  let level = [...words.stop, ...words.lower];
  let early: DueEntry[] = [];
  if (first) {
    const story = (await orElse(async () => (await o.firstStory?.(stop)) ?? null, null)) ?? [];
    const open = new Set(words.stopAndAbove);
    const met = [...new Set(story)].filter((k) => open.has(k) && !FUNCTION_WORDS.has(k));
    level = [...new Set([...met.slice(0, FIRST_DAY_NEW_WORDS), ...words.stop])];
  } else if (level.length < size) {
    const taken = new Set([
      ...cards.map((c) => c.key),
      ...dueItems.map((i) => i.key),
      ...doneToday,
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
  const noWords = words.saved.length + level.length + early.length + last.length === 0;
  if (first || due > 0 || noWords) {
    const { few, most } = newWordRange(minutes, size);
    const places = first
      ? FIRST_DAY_NEW_WORDS
      : noWords
        ? Math.max(few, Math.min(most, size - due))
        : few;
    const busy = new Set([...doneToday, ...cards.map((c) => c.key), ...early.map((e) => e.key)]);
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
  const topics = await Promise.all(
    // All asked together: the count reads the log once for them all.
    order.map(async (topic) => ({ topic, fresh: await orElse(() => o.freshCount(topic), 0) })),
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
    knownChecks: [],
    saved: words.saved,
    level: level.slice(0, NEW_LISTED),
    early,
    tapped: last,
    grammar: { topics, allMastered, saved: lastPlan[0]?.grammarSaved ?? 0 },
    away,
  };
}

/** The words never practiced, by where they come from; no word is in two lists (S13). */
function newWordLists(o: {
  fresh: readonly { key: string | null; deck: string; position: number }[];
  info: ReadonlyMap<string, WordInfo>;
  practiced: ReadonlySet<string>;
  cardKeys: ReadonlySet<string>;
  doneToday: ReadonlySet<string>;
  stop: StopLevel;
  starterFrom: number;
}) {
  const listed = new Set<string>();
  const at = STOPS.indexOf(o.stop);
  const saved: string[] = [];
  const bands = new Map<StopLevel, string[]>(STOPS.map((s) => [s, []]));
  const fromAnki: string[] = [];
  /** The stop's words of levels under the chosen one. */
  const under: string[] = [];
  // By position: saved words first, the newest one lowest, then the starter words by rank.
  for (const c of o.fresh) {
    const { key } = c;
    if (key === null || listed.has(key)) continue;
    if (o.practiced.has(key) || o.cardKeys.has(key) || o.doneToday.has(key)) continue;
    const state = o.info.get(key)?.state;
    if (state === "known" || state === "ignored") continue;
    const starter = starterLevelOf(c.deck);
    // A word the learner saved counts as "learning" from the start, before its first answer.
    if (c.position < 0) saved.push(key);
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
        !o.practiced.has(w.key) &&
        !o.doneToday.has(w.key),
    )
    .sort((a, b) => (b.lastLookupAt ?? 0) - (a.lastLookupAt ?? 0) || (a.key < b.key ? -1 : 1))
    .map((w) => w.key);
  return {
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
  items: Awaited<ReturnType<VuurtorenRepository["practiceItems"]>>;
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
      o.info.get(c.key)?.state !== "ignored",
  );
  if (candidates.length === 0) return [];

  const [rows, startDay, marks] = await Promise.all([
    o.repo.practiceAnswers(o.lang),
    o.repo.startDay(o.lang),
    o.repo.knownMarks(o.lang),
  ]);
  const keys = new Set(candidates.map((c) => c.key));
  const answers = new Map<string, EloAnswer[]>();
  for (const a of toEloAnswers(rows, KNOWN_KINDS)) {
    if (!keys.has(a.key)) continue;
    const list = answers.get(a.key);
    if (list) list.push(a);
    else answers.set(a.key, [a]);
  }
  const marked = new Set(marks.map((m) => m.key));
  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.due - a.due || (a.ref < b.ref ? -1 : 1))
    .filter((c) => {
      if (seen.has(c.key)) return false;
      seen.add(c.key);
      const known = o.info.get(c.key)?.state === "known";
      const rung = creditRung(answers.get(c.key) ?? [], c.key, startDay, {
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
