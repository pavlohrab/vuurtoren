/**
 * Grammar score per topic (spec S18, S19): Not met, In progress or Mastered, found by walking
 * the topic's answers in time order, since the state depends on the path (75% right can be
 * either). Topic answers (`fromTopic`) count here.
 */
import { studyDayStart } from "../native/text.js";

/** Fewest answers since the window start before a topic can be Mastered. */
export const MASTERY_MIN = 10;
/** The window: the last this many answers since the window start. */
export const MASTERY_WINDOW = 20;
/** Share of the window right to enter Mastered (`right * 5 >= window * 4`). */
export const MASTERY_SHARE = 0.8;
/** Mastered holds down to this share (it leaves at `right * 10 < window * 7`). */
export const MASTERY_KEEP = 0.7;
/** Days without an answer before a Mastered topic is due for a refresh. */
export const REFRESH_DAYS = 30;
/** Share of the refresh day's answers right to pass it (`right * 4 >= n * 3`, 6 of 8). */
export const REFRESH_PASS = 0.75;

const DAY = 86_400_000;

export type TopicState = "not-met" | "in-progress" | "mastered";

/** One graded answer to the topic; `correct` is true for a right answer, with a hint or not. */
export interface TopicAnswer {
  correct: boolean;
  at: number;
}

export interface TopicScore {
  state: TopicState;
  /** Answers since the window start (the first answer, or the first of a failed refresh). */
  answers: number;
  /** min(answers, 20): the last answers the share is taken over. */
  window: number;
  /** Right answers in the window. */
  right: number;
  /** round(right / window * 100); 0 with no window. */
  percent: number;
  lastAt: number | null;
  /** Mastered and `now` is on or after `refreshOn`. */
  refreshDue: boolean;
  /** Start of the study day 30 days after the last answer, while Mastered. */
  refreshOn: number | null;
  /** First answer of the window, while not Mastered. */
  inProgressSince: number | null;
}

const enters = (right: number, window: number, answers: number) =>
  answers >= MASTERY_MIN && right * 5 >= window * 4;
const leaves = (right: number, window: number, answers: number) =>
  answers >= MASTERY_MIN && right * 10 < window * 7;
const refreshOnFor = (lastAt: number) => studyDayStart(lastAt + REFRESH_DAYS * DAY);

export function topicScore(answers: readonly TopicAnswer[], now: number): TopicScore {
  const sorted = [...answers].sort((a, b) => a.at - b.at);
  let mastered = false;
  let start = 0; // index in `sorted` of the window start
  // The refresh under way: its first index and study day, or null.
  let refresh: { from: number; day: number } | null = null;

  const counts = (end: number) => {
    const n = end - start;
    const window = Math.min(n, MASTERY_WINDOW);
    let right = 0;
    for (let i = end - window; i < end; i++) if (sorted[i]!.correct) right++;
    return { n, window, right };
  };

  // Judges the refresh over its study day, once that day is over or at the last answer so far:
  // a pass keeps Mastered (then the 70% hold applies as usual), a fail sets In progress and
  // restarts the window at the refresh. The result can still change later in the refresh day.
  const closeRefresh = (end: number) => {
    if (!refresh) return;
    let right = 0;
    for (let i = refresh.from; i < end; i++) if (sorted[i]!.correct) right++;
    if (right * 4 >= (end - refresh.from) * 3) {
      const c = counts(end);
      if (leaves(c.right, c.window, c.n)) mastered = false;
    } else {
      mastered = false;
      start = refresh.from;
    }
    refresh = null;
  };

  for (let i = 0; i < sorted.length; i++) {
    const at = sorted[i]!.at;
    if (refresh && studyDayStart(at) !== refresh.day) closeRefresh(i);
    if (!refresh && mastered && i > 0 && at >= refreshOnFor(sorted[i - 1]!.at)) {
      refresh = { from: i, day: studyDayStart(at) };
    }
    if (refresh) continue; // the refresh decides the state, over the whole of its day
    const c = counts(i + 1);
    if (mastered ? leaves(c.right, c.window, c.n) : enters(c.right, c.window, c.n))
      mastered = !mastered;
  }
  closeRefresh(sorted.length);

  const { n, window, right } = counts(sorted.length);
  const lastAt = sorted.length ? sorted[sorted.length - 1]!.at : null;
  const refreshOn = mastered && lastAt !== null ? refreshOnFor(lastAt) : null;
  return {
    state: sorted.length === 0 ? "not-met" : mastered ? "mastered" : "in-progress",
    answers: n,
    window,
    right,
    percent: window ? Math.round((right / window) * 100) : 0,
    lastAt,
    refreshDue: refreshOn !== null && now >= refreshOn,
    refreshOn,
    inProgressSince: sorted.length && !mastered ? sorted[start]!.at : null,
  };
}
