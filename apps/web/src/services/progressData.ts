/** The numbers of Progress: the weeks from Monday, the month and the words by skill. */
import {
  type DayMark,
  type EloAnswer,
  type StopLevel,
  type WordRungRow,
  type WordSteps,
  byWord,
  reachedRung,
  rungCounts,
  rungsReached,
  splitMeaningKey,
  stepsByWord,
  studyDayStart,
  weekStart,
  wordsHere,
} from "@app/core";
import { type ActivityDay, type ActivityWeek, type KnownPoint, localDate } from "./activity.js";
import { toEloAnswers } from "./lessonSignals.js";
import { KNOWN_KINDS } from "./livePractice.js";
import { addDays } from "./todayDays.js";
import type { TodayDataDeps } from "./todayTypes.js";

/** The weeks of a chart. */
export const CHART_WEEKS = 12;

/** The starts of the last `weeks` weeks, oldest first; the last one is the week of `now`. */
const weekStarts = (now: number, weeks: number): number[] =>
  Array.from({ length: weeks }, (_, i) => addDays(weekStart(now), 7 * (i + 1 - weeks)));

/**
 * The last `weeks` weeks of `days`, which are study days (`groupStudyDays`), oldest first. A week
 * is Monday to Sunday, and the last one has its days so far.
 */
export function weeksFromMonday(
  days: readonly ActivityDay[],
  now: number,
  weeks = CHART_WEEKS,
): ActivityWeek[] {
  const today = localDate(studyDayStart(now));
  return weekStarts(now, weeks).map((monday) => {
    const start = localDate(monday);
    const next = localDate(addDays(monday, 7));
    const week: ActivityWeek = { start, pages: 0, exercises: 0, added: 0, reviews: 0 };
    for (const d of days) {
      if (d.date < start || d.date >= next || d.date > today) continue;
      week.pages += d.pages;
      week.exercises += d.exercises;
      week.added += d.added;
      week.reviews += d.reviews;
    }
    return week;
  });
}

/**
 * Of the cards added in the last `weeks` weeks, those known today: 0 on the first Monday, then the
 * number at the end of each week, and the last point is today. `firstCards` has the first card of
 * each known word (`knownLemmaCards`); one without a date is in no week.
 */
export function addedAndKnown(
  firstCards: readonly (number | null)[],
  now: number,
  weeks = CHART_WEEKS,
): KnownPoint[] {
  const starts = weekStarts(now, weeks);
  const first = starts[0]!;
  const added = firstCards.filter((t): t is number => t !== null && t >= first && t <= now);
  return [
    { date: localDate(first), known: 0 },
    ...starts.map((monday, i) => {
      const today = i === weeks - 1;
      const next = addDays(monday, 7);
      return {
        date: localDate(today ? studyDayStart(now) : addDays(monday, 6)),
        known: today ? added.length : added.filter((t) => t < next).length,
      };
    }),
  ];
}

export interface MonthDay {
  /** The day of the month. */
  day: number;
  inMonth: boolean;
  /** Null for a missed day, and for one that is still to come. */
  mark: "counted" | "free" | "today" | null;
}

/**
 * The month of today with the marks of `todayHistory`, from the Monday of the week of the 1st to
 * the last day of the month.
 */
export function monthCalendar(
  marks: Readonly<Record<number, DayMark>>,
  now: number,
  daysInARow: boolean,
): MonthDay[] {
  const today = studyDayStart(now);
  const month = new Date(today).getMonth();
  const until = new Date(new Date(today).getFullYear(), month + 1, 1, 4).getTime();
  const out: MonthDay[] = [];
  for (let day = weekStart(new Date(today).setDate(1)); day < until; day = addDays(day, 1)) {
    const mark = marks[day];
    const shown = mark === "counted" || (mark === "free" && daysInARow) ? mark : null;
    const date = new Date(day);
    out.push({
      day: date.getDate(),
      inMonth: date.getMonth() === month,
      mark: day === today && mark !== "counted" ? "today" : shown,
    });
  }
  return out;
}

/**
 * At most `most` words of `level` that count for Understand and not for Build yet, the best known
 * first and then the most common. Words marked known come after them until their check is done, since
 * a lesson asks that check and not Build, and words built today come last. A word whose meanings have cards is named by the first meaning
 * that is understood.
 */
export function wordsToBuild(
  rows: readonly WordRungRow[],
  level: StopLevel,
  most: number,
): string[] {
  const named = new Map<string, WordRungRow>();
  for (const row of rows) {
    const { lemma } = splitMeaningKey(row.key);
    if (row.credit === 1 && (row.key === lemma || !named.has(lemma))) named.set(lemma, row);
  }
  const known = (lemma: string) => named.get(lemma)!.pKnown ?? 0;
  /** 0 to build now, 1 waits for its check, 2 was built today and counts on another day. */
  const waits = (lemma: string) => {
    const { unchecked, builtToday } = named.get(lemma)!;
    return builtToday ? 2 : unchecked ? 1 : 0;
  };
  // `byWord` has the words by their rank, and the sort keeps that order among equals.
  return byWord(rows)
    .filter((w) => w.level === level && w.credit === 1)
    .sort((a, b) => waits(a.lemma) - waits(b.lemma) || known(b.lemma) - known(a.lemma))
    .slice(0, most)
    .map((w) => named.get(w.lemma)!.key);
}

/** The words at least at each skill, and in `week` those that got there since Monday. */
export interface SkillCounts {
  understand: number;
  build: number;
  write: number;
  /** Words with a right Use answer; null without an AI. */
  use: number | null;
  /** All the person's words, as Words counts them under All: what a skill's bar is a part of. */
  total: number;
  week: { understand: number; build: number; write: number };
}

export function createProgressData(
  deps: Pick<TodayDataDeps, "repo" | "lang" | "profile" | "now"> & {
    services: () => { wordRungs(): Promise<WordRungRow[]> };
    aiReady: () => boolean;
  },
): { wordSkills(): Promise<SkillCounts | null> } {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;

  /**
   * In the week a learner gets the day with flashcards: the steps by exercises alone, as an older app
   * counted them, so that this week's numbers do not fall. A card can have brought the word to
   * Understand weeks ago. Empty from the next week on.
   */
  async function byExercises(lang: string, monday: number): Promise<Map<string, WordSteps>> {
    const [last] = await repo.lastPlansBefore(lang, monday, 1);
    if (last?.cardPace !== undefined) return new Map();
    const right = new Map<string, EloAnswer[]>();
    for (const a of toEloAnswers(await repo.practiceAnswers(lang), KNOWN_KINDS)) {
      if (a.fromTopic || a.result !== 1) continue;
      const of = right.get(a.key);
      if (of) of.push(a);
      else right.set(a.key, [a]);
    }
    return stepsByWord(
      [...right].map(([key, answers]) => {
        const at = new Map(rungsReached(answers).map((r) => [r.rung, r.reachedAt]));
        return {
          key,
          firstAt: answers[0]!.at,
          reachedAt: [at.get(1) ?? null, at.get(2) ?? null, at.get(3) ?? null] as const,
        };
      }),
    );
  }

  /** How many of the words that count at each rung did not on Monday. */
  async function gained(rows: readonly WordRungRow[]): Promise<SkillCounts["week"]> {
    const lang = await deps.lang();
    const now = clock();
    const monday = weekStart(now);
    const steps = stepsByWord(await repo.wordSteps(lang));
    const old = await byExercises(lang, monday);
    const since = (lemma: string, rung: 1 | 2 | 3) =>
      [steps, old].some((of) => {
        const word = of.get(lemma);
        const at = word ? reachedRung(word, rung) : null;
        // A time still to come is that of a clock that once ran ahead.
        return at !== null && at >= monday && at <= now;
      });
    const fresh = byWord(rows).filter((w) => ([1, 2, 3] as const).some((r) => since(w.lemma, r)));
    if (fresh.length === 0) return { understand: 0, build: 0, write: 0 };

    // What a word counted at on Monday without its rungs: by its answers from before the start
    // day, and for Understand by a known card or "I know it". When a card became known is not
    // stored. It takes weeks, so a card that is known now was so on Monday.
    const lemmas = new Set(fresh.map((w) => w.lemma));
    const keys = rows.flatMap((r) => (lemmas.has(splitMeaningKey(r.key).lemma) ? [r.key] : []));
    const [startDay, words, marks] = await Promise.all([
      repo.startDay(lang),
      repo.wordsByKeys(lang, keys),
      repo.knownMarks(lang),
    ]);
    const before = new Map<string, number>();
    const note = (key: string, rung: number) => {
      const { lemma } = splitMeaningKey(key);
      before.set(lemma, Math.max(rung, before.get(lemma) ?? 0));
    };
    const reached = await repo.rungsBefore(lang, Math.min(startDay ?? monday, monday), keys);
    for (const [key, rung] of reached) note(key, rung);
    const markedNow = new Set(marks.flatMap((m) => (m.at >= monday ? [m.key] : [])));
    for (const w of words) if (w.state === "known" && !markedNow.has(w.key)) note(w.key, 1);

    const count = (rung: 1 | 2 | 3) =>
      fresh.filter(
        (w) => w.credit >= rung && since(w.lemma, rung) && (before.get(w.lemma) ?? 0) < rung,
      ).length;
    return { understand: count(1), build: count(2), write: count(3) };
  }

  return {
    async wordSkills() {
      if (!wordsHere(await deps.profile())) return null;
      const lang = await deps.lang();
      const [rows, words, moved] = await Promise.all([
        deps.services().wordRungs(),
        repo.words(lang),
        repo.nativeWordsNow(lang),
      ]);
      const [understand, build, write, use] = rungCounts(rows);
      return {
        understand,
        build,
        write,
        use: deps.aiReady() ? use : null,
        // A merged word is one row, under the name that stayed (as in `words()`).
        total: words.filter((w) => !moved.has(w.key)).length,
        week: await gained(rows),
      };
    },
  };
}
