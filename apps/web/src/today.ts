/**
 * The one line that says what today holds, the same on Read, Words and Practice:
 * "Today · 6 cards and 2 exercises". Cards the daily limit keeps for tomorrow are said
 * before starting, not only at the end.
 */
import { useQuery } from "@tanstack/react-query";
import { useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "./services/context.js";
import { plural } from "./format.js";
import { usePracticeOverview } from "./screens/practiceOverview.js";

/** `cards` null: cards are reviewed in Anki, so only exercises count. */
export function todayLine(cards: number | null, exercises: number): string {
  const parts = [
    cards ? plural(cards, "card") : null,
    exercises ? plural(exercises, "exercise") : null,
  ].filter(Boolean);
  return `Today · ${parts.length ? parts.join(" and ") : "nothing due"}`;
}

/** "4 cards wait for tomorrow (today’s limit)", or null. */
export function limitNote(deferred: number | undefined): string | null {
  if (!deferred) return null;
  return `${plural(deferred, "card")} ${deferred === 1 ? "waits" : "wait"} for tomorrow (today’s limit)`;
}

/**
 * Today's cards: the ones the review shows today, to repeat, new and to retry. The one count
 * for the Words badge, Read, Words and the review.
 */
export function cardsToday(r: {
  due: number;
  fresh: number;
  waiting?: number | undefined;
}): number {
  return r.due + r.fresh + (r.waiting ?? 0);
}

/**
 * Today's cards and exercises, from the same queries the screens already use. The exercises can
 * take seconds to count: until then `exercises` is undefined, and nothing waits for it.
 */
export function useToday() {
  const services = useServices();
  const native = useNativeMode();
  const known = useNativeModeKnown();
  const review = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    staleTime: 60_000,
    enabled: native,
  });
  const practice = usePracticeOverview();
  const r = review.data;
  const cards = native && r ? cardsToday(r) : null;
  const exercises = practice.data?.due;
  const ready = known && (!native || !!r);
  return {
    ready,
    native,
    cards,
    exercises,
    // Without the exercises only what is certain: never "nothing due".
    line: exercises === undefined && !cards ? "Today" : todayLine(cards, exercises ?? 0),
    limit: limitNote(native ? r?.deferred : undefined),
  };
}
