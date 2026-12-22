/**
 * The day plan of Today (spec S7, S9, S13, S13b and S20): what steps 1 and 2 hold, how much
 * waits for later days, and today's extra.
 */
import type { Rng } from "../practice/rng.js";
import { awayStage } from "./away.js";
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
    // awayStage is 1 or more from AWAY_DAYS on.
    ...(back && {
      away: {
        days: back.days,
        stage: awayStage(back.days) as 1 | 2 | 3,
        waiting: due - kept.length,
      },
    }),
  };
}

/**
 * Of the plans two devices made for one day, the one written first: the lowest HLC, which sorts
 * as text.
 */
export function choosePlan(plans: readonly { hlc: string; plan: DayPlan }[]): DayPlan | null {
  const [first] = [...plans].sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : 0));
  return first?.plan ?? null;
}
