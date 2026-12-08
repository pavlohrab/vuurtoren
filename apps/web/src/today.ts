/**
 * The one line that says what today holds, the same on Read, Words and Practice:
 * "Today · 6 cards and 2 exercises". Cards the daily limit keeps for tomorrow are said
 * before starting, not only at the end.
 */
import { useQuery } from "@tanstack/react-query";
import { useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "./services/context.js";
import { plural } from "./format.js";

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

/** Today's cards and exercises, from the same queries the screens already use. */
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
  const practice = useQuery({
    queryKey: ["practice", "overview"],
    queryFn: () => services.practiceOverview(),
    staleTime: 60_000,
  });
  const r = review.data;
  const cards = native && r ? r.due + r.fresh + (r.waiting ?? 0) : null;
  const exercises = practice.data?.due ?? 0;
  // Words studied but not practised yet: Practice offers them as a lesson ("Your new words").
  const newWords = practice.data?.newAvailable ?? 0;
  const ready = known && !!practice.data && (!native || !!r);
  return {
    ready,
    native,
    cards,
    exercises,
    newWords,
    line: todayLine(cards, exercises),
    limit: limitNote(native ? r?.deferred : undefined),
  };
}
