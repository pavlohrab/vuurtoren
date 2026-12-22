/**
 * Today's extra (spec S14 to S17): which practice a day offers on top of steps 1 and 2,
 * out of a grammar topic, words met in a text and words missed this week.
 */
import { studyDayStart } from "../native/text.js";
import type { TopicScore } from "../practice/grammarScore.js";
import type { Rng } from "../practice/rng.js";
import {
  BACKLOG,
  EXTRA_MAX,
  EXTRA_MIN,
  EXTRAS_PER_WEEK,
  GRAMMAR_EXTRA_MAX,
  GRAMMAR_EXTRA_MIN,
  GRAMMAR_PER_WEEK,
  GRAMMAR_PER_WEEK_B1,
  MASTERED_GAP_DAYS,
  ref,
} from "./refs.js";
import type { ExtraKind, ItemRef, StopLevel } from "./types.js";

const DAY = 86_400_000;

export interface ExtraCandidate {
  kind: ExtraKind;
  /** Items there are to practice; for grammar, the topic's item count, capped at 8. */
  pile: number;
  score: number;
  topic?: string;
  textId?: string;
  keys?: string[];
}

export function grammarNeed(o: { refreshDue: boolean; stuckWeek: boolean }): number {
  return 1 + (o.refreshDue ? 2 : 0) + (o.stuckWeek ? 1 : 0);
}

export function metNeed(n: number, oldestAgeDays: number): number {
  return Math.min(n, 20) / 10 + Math.min(oldestAgeDays, 14) / 7;
}

export function mistakesNeed(n: number): number {
  return Math.min(n, 20) / 10 + 0.5;
}

/** A topic of the learner's stop. */
export interface StopTopic {
  id: string;
  /** The grammar page offers Practice for it. */
  practicable: boolean;
  score: TopicScore;
}

/**
 * The topics a grammar extra may take, best first (S17). `topics` comes in the order of
 * `GRAMMAR_LEVELS`. A Mastered topic is listed only when it has had no answer for 60 days, or
 * when every practicable topic is Mastered and its refresh is due.
 */
export function grammarTopicOrder(
  topics: readonly StopTopic[],
  now: number,
): { topic: string; refreshDue: boolean; stuckWeek: boolean }[] {
  const open = topics.filter((t) => t.practicable);
  const oldestFirst = (a: StopTopic, b: StopTopic) => a.score.lastAt! - b.score.lastAt!;
  const mastered = open.filter((t) => t.score.state === "mastered").sort(oldestFirst);
  const idle = mastered.filter(
    (t) => now >= studyDayStart(t.score.lastAt! + MASTERED_GAP_DAYS * DAY),
  );
  const inProgress = open
    .filter((t) => t.score.state === "in-progress")
    .sort((a, b) => b.score.answers - a.score.answers);
  const notMet = open.filter((t) => t.score.state === "not-met");
  const refresh =
    mastered.length === open.length
      ? mastered.filter((t) => t.score.refreshDue && !idle.includes(t))
      : [];
  return [...idle, ...inProgress, ...notMet, ...refresh].map((t) => ({
    topic: t.id,
    refreshDue: t.score.refreshDue,
    stuckWeek: t.score.inProgressSince !== null && t.score.inProgressSince <= now - 7 * DAY,
  }));
}

/** A word tapped while reading a text. */
export interface Tap {
  key: string;
  textId: string;
  at: number;
}

/**
 * Words of one text that were tapped, never practiced and are not in steps 1 and 2: the text
 * with the most, and of two equal texts the one tapped last.
 */
export function metExtra(
  taps: readonly Tap[],
  practiced: ReadonlySet<string>,
  inPlan: ReadonlySet<string>,
  now: number,
): ExtraCandidate | null {
  const texts = new Map<string, { keys: Set<string>; oldest: number }>();
  for (const tap of [...taps].sort((a, b) => b.at - a.at)) {
    if (practiced.has(tap.key) || inPlan.has(tap.key)) continue;
    const text = texts.get(tap.textId) ?? { keys: new Set<string>(), oldest: tap.at };
    text.keys.add(tap.key); // a Set keeps the newest tap's place
    text.oldest = tap.at;
    texts.set(tap.textId, text);
  }
  // Texts were added newest tap first and the sort is stable.
  const best = [...texts].sort((a, b) => b[1].keys.size - a[1].keys.size)[0];
  if (!best || best[1].keys.size < EXTRA_MIN) return null;
  const [textId, { keys, oldest }] = best;
  return {
    kind: "met",
    pile: keys.size,
    score: metNeed(keys.size, Math.max(0, now - oldest) / DAY),
    textId,
    keys: [...keys],
  };
}

/** Words missed since `weekStart` that are not in steps 1 and 2, newest miss first. */
export function mistakesExtra(
  misses: readonly { key: string; at: number }[],
  inPlan: ReadonlySet<string>,
  weekStart: number,
): ExtraCandidate | null {
  const keys = new Set(
    [...misses]
      .filter((m) => m.at >= weekStart && !inPlan.has(m.key))
      .sort((a, b) => b.at - a.at)
      .map((m) => m.key),
  );
  if (keys.size < EXTRA_MIN) return null;
  return { kind: "mistakes", pile: keys.size, score: mistakesNeed(keys.size), keys: [...keys] };
}

/** The extra of an earlier study day; `day` is its start. */
export interface RecentExtra {
  day: number;
  kind: ExtraKind | null;
}

/** Today's extra, by the rules of S16 in their order; `recent` is newest first. */
export function pickExtra(
  cands: readonly ExtraCandidate[],
  o: {
    heavy: boolean;
    recent: readonly RecentExtra[];
    stopHasTopicsLeft: boolean;
    stop: StopLevel;
    today: number;
  },
  rng: Rng,
): ExtraCandidate | null {
  const ready = cands.filter(
    (c) => c.pile >= (c.kind === "grammar" ? GRAMMAR_EXTRA_MIN : EXTRA_MIN),
  );
  if (o.heavy) {
    const piles = ready.filter((c) => c.kind !== "grammar" && c.pile > BACKLOG);
    return piles.sort((a, b) => b.pile - a.pile)[0] ?? null;
  }
  // Half a day of slack, since a study day is 23 or 25 hours long at a clock change.
  const week = o.recent.filter((r) => r.day < o.today && r.day > o.today - 6.5 * DAY);
  if (week.filter((r) => r.kind !== null).length >= EXTRAS_PER_WEEK) return null;
  const yesterday = week.find((r) => r.day > o.today - 1.5 * DAY)?.kind;
  const left = ready.filter(
    (c) => c.kind !== yesterday || (c.kind === "grammar" && o.stop === "B1"),
  );
  const min = o.stop === "B1" ? GRAMMAR_PER_WEEK_B1 : GRAMMAR_PER_WEEK;
  const grammar = left.find((c) => c.kind === "grammar");
  if (grammar && o.stopHasTopicsLeft && week.filter((r) => r.kind === "grammar").length < min) {
    return grammar;
  }
  const drawn = left.map((c) => ({ c, total: c.score + rng() * 0.3 }));
  return drawn.sort((a, b) => b.total - a.total)[0]?.c ?? null;
}

/** The plan's items for the chosen extra. */
export function extraItems(c: ExtraCandidate): ItemRef[] {
  if (c.kind === "grammar") {
    const n = Math.min(c.pile, GRAMMAR_EXTRA_MAX);
    return Array.from({ length: n }, (_, i) => ref.grammar(c.topic!, i));
  }
  const toRef = c.kind === "met" ? ref.met : ref.mistake;
  return c.keys!.slice(0, Math.min(c.pile, EXTRA_MAX)).map(toRef);
}
