import type { CardSchedule } from "../native/types.js";
import { parseRef } from "./refs.js";
import type { DayPlan, ItemRef } from "./types.js";

/** A step at most this long is waited for in the day, as Anki's "learn ahead" limit. */
export const LEARN_AHEAD_MS = 20 * 60_000;

/** A card of the learner, as far as its steps need it. */
interface StepCard {
  id: number;
  /** The key of its word. */
  key: string | null;
  suspended: boolean;
  schedule?: CardSchedule;
}

/**
 * The list's items whose card is in a learning step of the day: they come back, so they are not done
 * (307). A longer step than `LEARN_AHEAD_MS` does not keep the day open. `inReview` are the cards
 * whose last answer of the day was given in Review, as a blank missed in the reader opens no day.
 */
export function refsInStep(
  plan: DayPlan,
  cards: readonly StepCard[],
  inReview: ReadonlySet<number>,
): Set<ItemRef> {
  const waiting = cards.filter(
    ({ id, suspended, schedule: s }) =>
      !suspended &&
      s !== undefined &&
      s.state !== 2 &&
      s.lastReview >= plan.day &&
      s.due < plan.dayEnd &&
      s.due - s.lastReview <= LEARN_AHEAD_MS &&
      inReview.has(id),
  );
  const ids = new Set(waiting.map((c) => c.id));
  const keys = new Set(waiting.map((c) => c.key));
  const inStep = (r: ItemRef) => {
    const p = parseRef(r);
    if (p.type === "c") return ids.has(p.cardId);
    return p.type !== "s" && p.type !== "g" && keys.has(p.key);
  };
  return new Set(plan.steps.flatMap((s) => s.items).filter(inStep));
}
