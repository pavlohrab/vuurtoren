import { useQuery } from "@tanstack/react-query";
import { type InspectorEntry, splitMeaningKey, type WordRungRow } from "@app/core";
import { useNativeMode } from "@app/ui";
import type { AppServices } from "../../services/types.js";
import { useServices } from "../../services/context.js";
import { RUNGS } from "../../shell/todayBadge.js";

/**
 * The one read of the rungs, for the word card, the list and the levels. It stands until something
 * marks it old.
 */
export const rungsQuery = (services: AppServices) => ({
  queryKey: RUNGS,
  queryFn: () => services.wordRungs(),
  staleTime: Infinity,
  gcTime: 60 * 60_000,
});

/**
 * Whether the list on Words calls this word Known by the rung it counts at (S61). Null while the
 * rungs are read, or read again after a save or an answer. With words in Anki there is no say.
 */
export function useCredited(entry: InspectorEntry | null): boolean | null | undefined {
  const nativeMode = useNativeMode();
  // The word's own card says it too, before the app has read where the cards are.
  const native = nativeMode || entry?.anki.native === true;
  const services = useServices();
  const rungs = useQuery({ ...rungsQuery(services), enabled: native && !!entry });
  if (!native || !entry) return undefined;
  if (rungs.isError) return false;
  if (!rungs.data || (rungs.isStale && rungs.isFetching)) return null;
  return rungs.data.some((r) => r.credit >= 1 && counts(r, entry.key));
}

/** A word counts by any of its meanings, a meaning for itself. */
const counts = (row: WordRungRow, key: string) =>
  row.key === key || splitMeaningKey(row.key).lemma === key;
