/**
 * A lesson outlives a visit to the page that its grammar link or its "AI settings" button opens.
 * The running lesson is kept in memory while the app is open (its exercises, where you are, what you
 * answered), so Back resumes it at the same exercise; and Back on the grammar topic opened from the
 * lesson returns to Practice, not to the Grammar list. Left another way, a lesson by choice is over.
 */
const KEY = "vuurtoren.practiceReturn";

/** The address a lesson runs at: a lesson by choice, or the day's. */
type PracticePlace = "/practice" | "/lesson";

export interface LiveLesson<E, A> {
  /** The lesson's words (`?words=`), "" for the daily lesson: a different list starts afresh. */
  focusKey: string;
  exercises: E[];
  index: number;
  answered: A[];
  skipped: number;
  unchecked?: number | undefined;
  /** `SessionState.missed` and `before`, so that the counts go on too. */
  missed: ReadonlySet<string>;
  before: { done: number; right: number };
  /** `SessionState.retried` and `secondGoes`: an open Try again goes on as one. */
  retried: ReadonlySet<string>;
  secondGoes: ReadonlyMap<string, string>;
  listening: boolean;
}

let live: LiveLesson<unknown, unknown> | null = null;

export function rememberLesson<E, A>(lesson: LiveLesson<E, A>): void {
  live = lesson as LiveLesson<unknown, unknown>;
}

export function liveLesson<E, A>(focusKey: string): LiveLesson<E, A> | null {
  return live && live.focusKey === focusKey ? (live as LiveLesson<E, A>) : null;
}

/** Whether the kept lesson is still this one; null asks whether none is kept. */
export function isKept(lesson: object | null): boolean {
  return live === lesson;
}

export function clearLesson(): void {
  live = null;
}

interface Entry {
  __TSR_key?: string;
  __TSR_index?: number;
}

/** The history entry of the lesson that its grammar link or "AI settings" was pressed in. */
let leftAt: Entry | undefined;

export function rememberLessonEntry(entry: Entry | undefined): void {
  leftAt = entry;
}

/** Whether the lesson at this entry was left through one of its links: Back brings the same entry. */
export const cameBackToLesson = (entry: string | undefined): boolean =>
  entry !== undefined && entry === leftAt?.__TSR_key;

/** Whether this entry is the page that a link in the lesson opened: the lesson is right behind it. */
export const isRightAfterLesson = ({ __TSR_index: at }: Entry): boolean =>
  at !== undefined && leftAt?.__TSR_index === at - 1;

/** Following a lesson's grammar link: Back on that topic comes back to Practice. */
export function rememberPracticeReturn(
  topic: string,
  search: Record<string, string>,
  to: PracticePlace = "/practice",
): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ topic, search, to }));
  } catch {
    // storage blocked: Back goes one level up as before
  }
}

/** The way back to Practice from grammar topic `topic`, or null. */
export function practiceReturnFor(
  topic: string,
): { to: PracticePlace; search: Record<string, string> } | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as {
      topic: string;
      search: Record<string, string>;
      to?: PracticePlace;
    } | null;
    return r && r.topic === topic ? { to: r.to ?? "/practice", search: r.search } : null;
  } catch {
    return null;
  }
}
