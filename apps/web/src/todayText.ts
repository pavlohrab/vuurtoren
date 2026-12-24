/** The lines about the day: how much there is, its lessons and the next one. */
import { type LessonHolds, isItemRef, minutesFor, parseRef, stepLine } from "@app/core";
import { plural } from "./format.js";
import type { TodayView } from "./services/types.js";

/** Null while the number is not known. */
export function countLine({ counting, progress: { done, total } }: TodayView): string | null {
  if (counting) return null;
  return done === 0 ? `${total} to practice today` : `${done} of ${total} done`;
}

/** A finished day: its lessons and the minutes they took. */
export function doneLine({ progress, spentMinutes }: TodayView): string {
  return `${plural(progress.lessons, "lesson")}, ${plural(Math.max(1, spentMinutes), "minute")}`;
}

/** Null without lessons, or when only cards for Review are left, and while nothing is known. */
export function lessonsLine(v: TodayView): string | null {
  const { total, done, finished, lessons, lessonsLeft } = v.progress;
  if (total === 0 || lessons === 0 || v.counting) return null;
  if (finished) return doneLine(v);
  if (done === 0) return `${plural(lessons, "lesson")}, about ${plural(v.minutes, "minute")}`;
  return lessonsLeft === 0 ? null : `${plural(lessonsLeft, "lesson")} left`;
}

/** Null when no lesson has anything to ask, and while the lessons are not known. */
export function nextLine({ next, plan, counting }: TodayView): string | null {
  if (!next || "review" in next || next.left === null || counting) return null;
  const about = plural(minutesFor(next.left, plan.pace), "minute");
  return `Lesson ${next.index} of ${next.of}, about ${about}${next.done > 0 ? " left" : ""}`;
}

/**
 * The card's line on a day back (TX-back). The second sentence speaks of the words that are due,
 * so it stays out when the day's list has none. Null on other days.
 */
export function awayLine({ plan }: TodayView): string | null {
  if (!plan.away) return null;
  const first = `You were away for ${plural(plan.away.days, "day")}.`;
  const due = plan.steps.some((s) =>
    s.items.some((i) => isItemRef(i) && ["c", "x"].includes(parseRef(i).type)),
  );
  return due
    ? `${first} Your words come back little by little, with only a few new ones at first.`
    : first;
}

/** The day on which the last of the weather went. */
export const LIT_AGAIN = "The lighthouse is lit again.";

/** Says once why the lighthouse has weathered. */
export const WEATHER_NOTE =
  "While you were away, the lighthouse weathered. Each lesson you finish repairs a part of it.";

const sumOf = (all: readonly LessonHolds[]): LessonHolds =>
  all.reduce(
    (a, b) => ({
      cards: a.cards + b.cards,
      newWords: a.newWords + b.newWords,
      exercises: a.exercises + b.exercises,
      checks: a.checks + b.checks,
      grammar: a.grammar + b.grammar,
      from: null,
    }),
    { cards: 0, newWords: 0, exercises: 0, checks: 0, grammar: 0, from: null },
  );

/** The rows of the opened list: each step of the day with what it holds, or how much is done. */
export function stepLines({ progress, holds, stepNames }: TodayView) {
  const isGrammar = (kind: string) => kind === "grammar";
  // Grammar is one lesson, so what is left of the others is the rest.
  const openGrammar = progress.steps
    .filter((s) => isGrammar(s.kind) && s.done < s.total)
    .reduce((n, s) => n + s.lessons, 0);
  return progress.steps.map((s, i) => {
    const grammar = isGrammar(s.kind);
    const of = holds.filter((h) => h !== null).filter((h) => h.grammar > 0 === grammar);
    const line = stepLine(sumOf(of), {
      total: s.total,
      done: s.done,
      lessons: s.lessons,
      lessonsLeft: grammar ? s.lessons : progress.lessonsLeft - openGrammar,
    });
    return {
      name: stepNames[i] ?? "",
      line: grammar && s.done === 0 ? `Grammar, ${line}` : line,
      done: s.done >= s.total,
    };
  });
}

/** Whether a lesson that is still open has cards, or only cards for Review are left. */
export function cardsLeft({ next, holds }: TodayView): boolean {
  if (!next) return false;
  if ("review" in next) return true;
  const here = next.cards ?? holds[next.index - 1]?.cards ?? 0;
  return here > 0 || holds.slice(next.index).some((h) => (h?.cards ?? 0) > 0);
}

/** The button for new words after the list, or on a day that had none (`finished` false). */
export const moreNewWords = (n: number, finished: boolean): string =>
  `Learn ${n} ${finished ? "more " : ""}new ${n === 1 ? "word" : "words"}`;

/** What comes back tomorrow; null when that is nothing. The story is named in the first week. */
export function tomorrowLine(
  { items, newStory }: { items: number; newStory: boolean },
  firstWeek: boolean,
): string | null {
  if (items === 0) return null;
  const story = firstWeek && newStory ? ", and a new story" : "";
  return `Tomorrow: ${plural(items, "word")} ${items === 1 ? "comes" : "come"} back${story}.`;
}
