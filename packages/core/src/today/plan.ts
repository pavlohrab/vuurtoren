/**
 * The day plan of Today (spec S7, S9, S13, S13b and S20): what steps 1 and 2 hold, how much
 * waits for later days, and today's extra.
 */
import type { Rng } from "../practice/rng.js";
import { ALL_SKILLS, type Skill } from "../practice/types.js";
import {
  extraItems,
  metExtra,
  mistakesExtra,
  pickExtra,
  type ExtraCandidate,
  type RecentExtra,
  type Tap,
} from "./extra.js";
import {
  AWAY_DAYS,
  DAY_BACK_NEW_WORDS,
  isItemRef,
  KNOWN_CHECKS_PER_DAY,
  MAX_CAP,
  NORMAL_CAP,
  ref,
} from "./refs.js";
import type { DayPlan, ItemRef, PlanStep, StopLevel } from "./types.js";

/** A card or practice item due before the day's end. */
export interface DueEntry {
  ref: ItemRef;
  key: string;
  due: number;
}

export interface DayPlanInput {
  /** Start of the study day, ms. */
  day: number;
  dayEnd: number;
  stop: StopLevel;
  native: boolean;
  /** Words with a card. In native mode their practice items are retired (S9). */
  cardKeys: ReadonlySet<string>;
  /** Due cards, already within the learner's own review caps. */
  cards: readonly DueEntry[];
  items: readonly DueEntry[];
  /** Keys marked I know it that wait for their check, oldest first. */
  knownChecks: readonly string[];
  /** Keys of the stop's new words. */
  newWords: readonly string[];
  newWordsPerDay: number;
  grammar: ExtraCandidate | null;
  taps: readonly Tap[];
  practiced: ReadonlySet<string>;
  misses: readonly { key: string; at: number }[];
  weekStart: number;
  /** Extras of earlier days, newest first, at most one entry per study day. */
  recent: readonly RecentExtra[];
  stopHasTopicsLeft: boolean;
  /** Days away and the usual size from before the break. */
  away: { days: number; usual: number } | null;
}

export function buildDayPlan(input: DayPlanInput, rng: Rng): DayPlan {
  const items = input.items.filter((i) => !(input.native && input.cardKeys.has(i.key)));
  const pile = [...input.cards, ...items].sort(
    (a, b) => a.due - b.due || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0),
  );
  const due = pile.length;
  const back = input.away && input.away.days >= AWAY_DAYS ? input.away : null;

  // Room for new words under the day's size. On a day back they take at most half of the usual
  // size while due words wait, so that the day still brings old words back.
  const room = back
    ? Math.min(DAY_BACK_NEW_WORDS, Math.max(Math.floor(back.usual / 2), back.usual - due))
    : Math.max(0, NORMAL_CAP - due);
  const newKeys = input.newWords.slice(0, Math.min(input.newWordsPerDay, room));
  const kept = pile.slice(0, back ? back.usual - newKeys.length : MAX_CAP);
  const checks = input.knownChecks.slice(0, KNOWN_CHECKS_PER_DAY);

  // Native mode has one step, "Your words", which holds the pile between checks and new words.
  const dueRefs = kept.map((e) => e.ref);
  const words = [
    ...checks.map(ref.known),
    ...(input.native ? dueRefs : []),
    ...newKeys.map(ref.newWord),
  ];
  const steps: PlanStep[] = [
    { kind: "words" as const, items: words },
    { kind: "exercises" as const, items: input.native ? [] : dueRefs },
  ].filter((s) => s.items.length > 0);

  const inPlan = new Set([...checks, ...kept.map((e) => e.key), ...newKeys]);
  const candidates = [
    input.grammar,
    metExtra(input.taps, input.practiced, inPlan, input.day),
    mistakesExtra(input.misses, inPlan, input.weekStart),
  ].filter((c) => c !== null);
  const extra = pickExtra(
    candidates,
    {
      heavy: !back && due > NORMAL_CAP,
      recent: input.recent,
      stopHasTopicsLeft: input.stopHasTopicsLeft,
      stop: input.stop,
      today: input.day,
    },
    rng,
  );
  if (extra) {
    const { kind, topic, textId } = extra;
    steps.push({
      kind: "extra",
      items: extraItems(extra),
      extra: {
        kind,
        ...(topic !== undefined && { topic }),
        ...(textId !== undefined && { textId }),
      },
    });
  }

  return {
    day: input.day,
    dayEnd: input.dayEnd,
    stop: input.stop,
    steps,
    spread: back ? 0 : Math.max(0, due - MAX_CAP),
    newWordsPaused: !back && due >= NORMAL_CAP,
    ...(back && { away: { days: back.days, waiting: due - kept.length } }),
  };
}

/** The refs a graded answer does (spec 5.5). A grammar topic answer does only the ones it carries. */
export function answerRefs(a: {
  key: string;
  skill: Skill;
  fromTopic?: boolean;
  planRefs?: readonly ItemRef[];
}): ItemRef[] {
  const word = a.fromTopic
    ? []
    : [
        ref.item(a.key, a.skill),
        ref.newWord(a.key),
        ref.known(a.key),
        ref.met(a.key),
        ref.mistake(a.key),
      ];
  return [...word, ...(a.planRefs ?? [])];
}

/**
 * The refs a card review does: the card, the practice items of its word (planned before the word
 * had a card) and, on the card's first review, the new word.
 */
export function reviewRefs(r: { cardId: number; key: string | null; first: boolean }): ItemRef[] {
  const { key } = r;
  if (key === null) return [ref.card(r.cardId)];
  return [
    ref.card(r.cardId),
    ...ALL_SKILLS.map((s) => ref.item(key, s)),
    ...(r.first ? [ref.newWord(key)] : []),
  ];
}

/**
 * Which of the plans made for one day holds: the newest one older than the day's first answer to
 * a planned item. With no such answer it is the newest plan, and the oldest when every plan is
 * younger than the answer. An answer counts when any of the plans holds one of its refs. The
 * result depends only on the plans and answers, so devices agree. `hlc` sorts as text.
 */
export function choosePlan<P extends { hlc: string; plan: DayPlan }>(
  plans: readonly P[],
  answers: readonly { hlc: string; at: number; refs: readonly ItemRef[] }[],
): P | null {
  if (plans.length === 0) return null;
  const held = plans.map(({ plan }) => ({
    from: plan.day,
    to: plan.dayEnd,
    refs: new Set(plan.steps.flatMap((s) => s.items)),
  }));
  let first: string | null = null;
  for (const a of answers) {
    if (first !== null && a.hlc >= first) continue;
    if (held.some((p) => a.at >= p.from && a.at < p.to && a.refs.some((r) => p.refs.has(r))))
      first = a.hlc;
  }
  const newest = (list: readonly P[]) => list.reduce((a, b) => (b.hlc > a.hlc ? b : a));
  if (first === null) return newest(plans);
  const cut = first;
  const older = plans.filter((p) => p.hlc < cut);
  return older.length > 0 ? newest(older) : plans.reduce((a, b) => (b.hlc < a.hlc ? b : a));
}

/** A stored plan without the refs this app cannot read, and without a step they leave empty. */
export function readablePlan(plan: DayPlan): DayPlan {
  return {
    ...plan,
    steps: plan.steps
      .map((s) => ({ ...s, items: s.items.filter(isItemRef) }))
      .filter((s) => s.items.length > 0),
  };
}
