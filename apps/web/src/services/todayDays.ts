/** The texts read and the days that counted (spec S30, S30b, S35). */
import {
  type DayMark,
  FINISH_SHARE,
  type SeenParts,
  type StopLevel,
  type TextRead,
  dayCounts,
  daysInRow,
  planProgress,
  runDisplay,
  seenParts,
  studyDayHere,
  studyDayStart,
} from "@app/core";
import type { ReadRange, SeenRange, TextSeen, VuurtorenRepository } from "@app/db";
import { loadShelf, storySlugOf } from "./stories.js";
import { doneAtEnd } from "./todayDone.js";
import { lessonSizeOf, lessonSizeOn } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export const DAY_MS = 86_400_000;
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

/** The start of the study day `n` dates after `day`. */
export function addDays(day: number, n: number): number {
  const d = new Date(day);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** How many dates `to` is after `from`, both the start of a study day: one can last 23 hours. */
export const daysBetween = (from: number, to: number): number => Math.round((to - from) / DAY_MS);

/** The answers and pages of each study day from `since` on, by its start here. */
export async function studiedDays(
  repo: VuurtorenRepository,
  lang: string,
  since: number,
): Promise<Map<number, { answers: number; pages: number }>> {
  const days = new Map<number, { answers: number; pages: number }>();
  // A day of another time zone can begin up to 12 hours earlier.
  for (const s of await repo.studyDays(lang, since - DAY_MS / 2)) {
    const day = studyDayHere(s.day);
    if (day < since) continue;
    const d = days.get(day) ?? { answers: 0, pages: 0 };
    days.set(day, { answers: d.answers + s.answers + s.reviews, pages: d.pages + s.pages });
  }
  return days;
}

/** What was read on each study day. */
interface ReadDay {
  /** Words on screen for the first time. */
  words: number;
  /** A text was finished. */
  finished: boolean;
}

/**
 * The ranges oldest first, so that words count on the day they were first seen, and a text on the
 * day it was first finished. A text read again after Mark as not read is no new one. `finishes`
 * holds when each text was finished.
 */
function readByDay(ranges: readonly ReadRange[]): {
  days: Map<number, ReadDay>;
  finishes: Map<string, number>;
} {
  const days = new Map<number, ReadDay>();
  const finishes = new Map<string, number>();
  const texts = new Map<string, SeenParts>();
  for (const r of ranges) {
    const day = studyDayStart(r.at);
    let d = days.get(day);
    if (!d) days.set(day, (d = { words: 0, finished: false }));
    let text = texts.get(r.textId);
    if (!text) texts.set(r.textId, (text = seenParts()));
    const before = text.share();
    d.words += r.words * text.add(r, r.chars);
    if (before >= FINISH_SHARE || text.share() < FINISH_SHARE) continue;
    d.finished = true;
    finishes.set(r.textId, r.at);
  }
  return { days, finishes };
}

/** `texts` as they were at the start of `day`: with the share that had been seen by then. */
export async function textsOn(
  repo: VuurtorenRepository,
  lang: string,
  texts: readonly TextRead[],
  day: number,
): Promise<TextRead[]> {
  // The texts with a range since then, each with all its ranges.
  const before = new Map<string, SeenParts>();
  for (const r of await repo.readRanges(lang, day)) {
    let text = before.get(r.textId);
    if (!text) before.set(r.textId, (text = seenParts()));
    if (r.at < day) text.add(r, r.chars);
  }
  // What was read before a Mark as not read counts no more, so a share is never above the one now.
  return texts.map((t) => {
    const then = before.get(t.textId)?.share() ?? t.share;
    return { ...t, share: Math.min(t.share, then) };
  });
}

/** The same for every copy of one built-in story. */
function oneTextId({ textId, sourceRef }: Pick<TextSeen, "textId" | "sourceRef">): string {
  const slug = storySlugOf(sourceRef);
  return slug ? `story ${slug}` : `text ${textId}`;
}

/** The copies of one built-in story as one text: the most that was seen, the first finish. */
function onePerStory(texts: readonly TextSeen[]): TextSeen[] {
  const out = new Map<string, TextSeen>();
  for (const t of texts) {
    const id = oneTextId(t);
    const had = out.get(id);
    if (!had) {
      out.set(id, t);
      continue;
    }
    const finishes = [had, t].flatMap((x) => x.finishedAt ?? []);
    out.set(id, {
      ...(t.share > had.share ? t : had),
      finishedAt: finishes.length > 0 ? Math.min(...finishes) : null,
    });
  }
  return [...out.values()];
}

/**
 * When each text was finished that was finished for the first time on `day` or later, by the rule
 * of `readByDay`: Mark as not read takes no finish away, and the next one is no first one.
 */
export async function firstFinishes(
  repo: VuurtorenRepository,
  lang: string,
  day: number,
): Promise<number[]> {
  const { finishes } = readByDay(await repo.readRanges(lang, day));
  if (![...finishes.values()].some((at) => at >= day)) return [];
  const texts = await repo.textsSeen(lang);
  const ids = new Map(texts.map((t) => [t.textId, oneTextId(t)]));
  const first = new Map<string, number>();
  const note = (id: string, at: number) => first.set(id, Math.min(at, first.get(id) ?? Infinity));
  // A copy of a story that was finished before has no range since then.
  for (const t of texts) if (t.finishedAt !== null) note(oneTextId(t), t.finishedAt);
  for (const [textId, at] of finishes)
    note(ids.get(textId) ?? oneTextId({ textId, sourceRef: null }), at);
  return [...first.values()].filter((at) => at >= day);
}

export function createTodayDays(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "textsRead" | "finishedTexts" | "todayHistory" | "todayCounts"> {
  const { repo } = deps;
  const clock = deps.now ?? Date.now;

  const textsRead = async (): Promise<TextRead[]> => {
    const texts = onePerStory(await repo.textsSeen(await deps.lang()));
    const levels = await levelsOf(texts);
    return texts.map(({ textId, words, share, finishedAt }) => ({
      textId,
      level: levels.get(textId) ?? null,
      words,
      share,
      finishedAt,
    }));
  };

  /**
   * The study days from `since` on, and whether each counts; with the list of today. From the start
   * day on, a day that counts is written down here, and a day written down counts (S30).
   */
  async function daysSince(since: number, today: number) {
    const lang = await deps.lang();
    const [settings, startDay, stored, ranges, written, list] = await Promise.all([
      deps.settings(),
      repo.startDay(lang),
      studiedDays(repo, lang, since),
      repo.readRanges(lang, since),
      deps.list.doneDays(lang),
      deps.list.listNow(),
    ]);
    // Not written yet, or by a clock that ran ahead: this is the day the learner starts.
    const start = Math.min(today, startDay === null ? today : studyDayHere(startDay));
    const read = readByDay(ranges).days;
    const days = new Map<number, { answers: number; pages: number }>();
    for (const day of [today, ...read.keys(), ...written]) days.set(day, { answers: 0, pages: 0 });
    for (const [day, d] of stored) days.set(day, d);
    const all = [...days]
      .filter(([day]) => day >= since)
      .map(([day, { answers, pages }]) => {
        const r = read.get(day);
        const facts = {
          answers,
          size: day === today && list ? lessonSizeOn(list.plan, settings) : lessonSizeOf(settings),
          finishedText: r?.finished ?? false,
          wordsRead: Math.round(r?.words ?? 0),
        };
        // Before the start day a day with practice, a review or reading counts (R14.5).
        const counts =
          written.has(day) ||
          (day < start
            ? answers > 0 || pages > 0 || r !== undefined
            : dayCounts({ ...facts, plan: null }) ||
              (answers > 0 && day === today && !!list?.finished));
        return { day, facts, counts };
      });

    const unwritten = all.filter(({ day }) => day >= start && day <= today && !written.has(day));
    // The plans of days that are over: for the day to write, and for what a list gave to a day
    // without enough answers of its own.
    const open = new Map(
      unwritten.flatMap((d) =>
        d.day !== today && (d.counts || d.facts.answers > 0) ? [[d.day, d]] : [],
      ),
    );
    /** The day as its plan has it, which may have begun in another time zone. */
    const planDays = new Map<number, number>();
    if (list) planDays.set(studyDayHere(list.plan.day), list.plan.day);
    const plans = (
      open.size === 0
        ? []
        : await repo.todayPlans(lang, Math.min(...open.keys()) - DAY_MS / 2, [...open.keys()])
    ).flatMap((plan) => {
      const day = studyDayHere(plan.day);
      planDays.set(day, plan.day);
      const d = open.get(day);
      if (d) d.counts ||= dayCounts({ ...d.facts, size: lessonSizeOn(plan, settings), plan: null });
      return d && !d.counts ? [{ plan, d }] : [];
    });
    const done = await doneAtEnd(
      repo,
      lang,
      plans.map((p) => p.plan),
    );
    for (const [i, { plan, d }] of plans.entries())
      d.counts ||= dayCounts({ ...d.facts, plan: planProgress(plan, done[i]!, 1) });

    deps.list.noteDone(
      lang,
      unwritten.flatMap((d) => (d.counts ? [planDays.get(d.day) ?? d.day] : [])),
    );
    const need = all.find((d) => d.day === today)!.facts.size;
    const size = list && list.total > 0 && list.total < need ? list.total : need;
    return { days: all, size, settings };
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
      const from = addDays(today, 1 - days);
      const shown: Record<number, DayMark> = {};
      for (const [day, mark] of marks)
        if (day >= from) shown[day] = mark === "free" && !on ? "missed" : mark;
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
