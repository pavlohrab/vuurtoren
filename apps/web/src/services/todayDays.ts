/** The texts read and the days that counted (spec S30, S30b, S35). */
import {
  type DayMark,
  type DayPlan,
  type StopLevel,
  type TextRead,
  addRange,
  dayCounts,
  daysInRow,
  planProgress,
  runDisplay,
  studyDayHere,
  studyDayStart,
} from "@app/core";
import type { SeenRange, TextSeen, VuurtorenRepository } from "@app/db";
import { loadShelf, storySlugOf } from "./stories.js";
import { doneAtEnd } from "./todayDone.js";
import { lessonSizeOf } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

const DAY_MS = 86_400_000;
/** The marks a calendar shows: six weeks. */
const HISTORY_DAYS = 42;

/**
 * The ranges of texts seen for 2 s, on every device, since `since` when given, oldest first. Offsets
 * are characters of the text (UTF-16 units).
 */
export async function seenSince(repo: VuurtorenRepository, since?: number): Promise<SeenRange[]> {
  const ranges = await repo.seenRanges();
  return since === undefined ? ranges : ranges.filter((r) => r.at >= since);
}

/** The level a text is labeled with, as a stop. A C1 text counts at the last stop. */
function stopOf(level: string | null): StopLevel | null {
  const found = /^(A1|A2|B1|B2|C1|C2)\b/i.exec(level?.trim() ?? "")?.[1]?.toUpperCase();
  if (!found) return null;
  return found.startsWith("C") ? "B2" : (found as StopLevel);
}

/** Level of texts: their own, else the one of the built-in story they are. */
async function levelsOf(texts: readonly TextSeen[]): Promise<Map<string, StopLevel | null>> {
  const own = new Map(texts.map((t) => [t.textId, stopOf(t.level)]));
  const stories = texts.filter((t) => !own.get(t.textId) && storySlugOf(t.sourceRef));
  if (stories.length === 0) return own;
  const levels = new Map((await loadShelf()).map((s) => [s.slug, stopOf(s.level)]));
  for (const t of stories) own.set(t.textId, levels.get(storySlugOf(t.sourceRef)!) ?? null);
  return own;
}

const totalOf = (plan: DayPlan) => plan.steps.reduce((n, s) => n + s.items.length, 0);

/** What was read on each study day. */
interface ReadDay {
  /** Words on screen for the first time. */
  words: number;
  /** A text was finished. */
  finished: boolean;
}

/** The ranges oldest first, so that words count on the day they were first seen. */
function readByDay(texts: readonly TextSeen[], ranges: readonly SeenRange[]): Map<number, ReadDay> {
  const days = new Map<number, ReadDay>();
  const dayOf = (at: number): ReadDay => {
    const day = studyDayStart(at);
    let d = days.get(day);
    if (!d) days.set(day, (d = { words: 0, finished: false }));
    return d;
  };
  const byId = new Map(texts.map((t) => [t.textId, { ...t, union: [] as [number, number][] }]));
  for (const r of ranges) {
    const t = byId.get(r.textId);
    if (!t) continue;
    const d = dayOf(r.at);
    if (t.chars > 0) d.words += (t.words * addRange(t.union, r, t.chars)) / t.chars;
  }
  for (const t of texts) if (t.finishedAt !== null) dayOf(t.finishedAt).finished = true;
  return days;
}

export function createTodayDays(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "textsRead" | "finishedTexts" | "todayHistory" | "todayCounts"> {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;

  const textsRead = async (): Promise<TextRead[]> => {
    const texts = await repo.textsSeen(await deps.lang());
    const levels = await levelsOf(texts);
    return texts.map(({ textId, words, share, finishedAt }) => ({
      textId,
      level: levels.get(textId) ?? null,
      words,
      share,
      finishedAt,
    }));
  };

  /** The study days from `since` on, and whether each counts; with the list of today. */
  async function daysSince(since: number, today: number) {
    const lang = await deps.lang();
    const [settings, startDay, stored, texts, ranges] = await Promise.all([
      deps.settings(),
      repo.startDay(lang),
      // A day of another time zone can begin up to 12 hours earlier.
      repo.studyDays(lang, since - DAY_MS / 2),
      repo.textsSeen(lang),
      seenSince(repo),
    ]);
    const size = lessonSizeOf(settings);
    // Not written yet, or by a clock that ran ahead: this is the day the learner starts.
    const start = Math.min(today, startDay === null ? today : studyDayHere(startDay));
    const read = readByDay(texts, ranges);
    const days = new Map<number, { answers: number; pages: number }>();
    for (const day of [today, ...read.keys()]) days.set(day, { answers: 0, pages: 0 });
    for (const s of stored) {
      const day = studyDayHere(s.day);
      const d = days.get(day) ?? { answers: 0, pages: 0 };
      days.set(day, {
        answers: d.answers + s.answers + s.reviews,
        pages: d.pages + s.pages,
      });
    }
    const all = [...days]
      .filter(([day]) => day >= since)
      .map(([day, { answers, pages }]) => {
        const r = read.get(day);
        const facts = {
          answers,
          size,
          finishedText: r?.finished ?? false,
          wordsRead: Math.round(r?.words ?? 0),
        };
        // Before the start day a day with practice, a review or reading counts (R14.5).
        const counts =
          day < start
            ? answers > 0 || pages > 0 || r !== undefined
            : dayCounts({ ...facts, plan: null });
        return { day, facts, counts };
      });

    // The list matters only for a day with fewer answers than a lesson. Today's is always read, for
    // what the day needs.
    const open = all.filter(
      ({ day, facts, counts }) => day === today || (day >= start && !counts && facts.answers > 0),
    );
    const plans = (
      await repo.todayPlans(
        lang,
        Math.min(...open.map((d) => d.day)) - DAY_MS / 2,
        open.map((d) => d.day),
      )
    ).map((plan) => ({ plan, day: studyDayHere(plan.day), total: totalOf(plan) }));
    const small = plans.filter((p) => p.total > 0 && p.total < size);
    const done = await doneAtEnd(
      repo,
      lang,
      small.map((p) => p.plan),
    );
    const byDay = new Map(all.map((d) => [d.day, d]));
    for (const [i, { plan, day }] of small.entries()) {
      const d = byDay.get(day);
      if (!d || day < start) continue;
      d.counts ||= dayCounts({ ...d.facts, plan: planProgress(plan, done[i]!, size) });
    }
    const list = small.findLast((p) => p.day === today)?.total;
    return { days: all, size: list ?? size, settings };
  }

  return {
    textsRead,
    async finishedTexts() {
      return (await textsRead())
        .flatMap(({ textId, level, words, finishedAt }) =>
          finishedAt === null ? [] : [{ textId, level, words, at: finishedAt }],
        )
        .sort((a, b) => a.at - b.at);
    },

    async todayHistory(days = HISTORY_DAYS) {
      const today = studyDayStart(clock());
      const { days: all, settings } = await daysSince(0, today);
      // The whole history: a run that began before the days shown is still that long.
      const { current, best, marks } = daysInRow(all, today);
      const on = settings.daysInARow;
      const from = new Date(today);
      from.setDate(from.getDate() - (days - 1));
      const shown: Record<number, DayMark> = {};
      for (const [day, mark] of marks)
        if (day >= from.getTime()) shown[day] = mark === "free" && !on ? "missed" : mark;
      return {
        ...(on ? { current, best } : {}),
        marks: shown,
        display: runDisplay(on ? current : 0, marks, today),
      };
    },

    async todayCounts() {
      const today = studyDayStart(clock());
      const { days, size } = await daysSince(today, today);
      const { facts, counts } = days.find((d) => d.day === today)!;
      return { counts, answers: facts.answers, size };
    },
  };
}
