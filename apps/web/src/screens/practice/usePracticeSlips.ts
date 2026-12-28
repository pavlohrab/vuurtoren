/** The slips of Practice, and whether their numbers may be pressed. */
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { noVoiceNow, useDutchVoice } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { Slips } from "../../services/todayTypes.js";
import { answersSaved } from "../answerSaves.js";
import { keepWhileSame, noted } from "./stands.js";

/**
 * "now": nothing was written since it was read. "again": being read once more.
 * "old": something was written since, so the numbers are known to be wrong.
 */
export type Fresh = "now" | "again" | "old";

/** How fresh the answer of a query is that is read at every show or when it is old. */
export function freshOf(
  client: QueryClient,
  queryKey: readonly unknown[],
  // `isStale` is read so that the page hears when the answer is marked old.
  { isFetching, isStale }: { isFetching: boolean; isStale: boolean },
): Fresh {
  if (isStale && client.getQueryState(queryKey)?.isInvalidated) return "old";
  return isFetching ? "again" : "now";
}

export interface PracticeSlips {
  slips: Slips | undefined;
  fresh: Fresh;
  /** They can't be read. */
  error: unknown;
  retry: () => void;
}

/**
 * `enabled` once the day is read, so that the words named are the ones that are asked. With `only`
 * just the two slips of Words are read.
 */
export function usePracticeSlips(enabled: boolean, only?: "words"): PracticeSlips {
  const services = useServices();
  const client = useQueryClient();
  const voice = useDutchVoice();
  const queryKey = ["slips", "practice", voice, ...(only ? [only] : [])];
  const on = enabled && voice !== undefined;
  const query = useQuery({
    queryKey,
    // An answer on its way is saved first. Left or asked again meanwhile, nothing is read.
    queryFn: async (context) => {
      await answersSaved();
      context.signal.throwIfAborted();
      return noted(context, () =>
        services.slips("practice", {
          noVoice: noVoiceNow(),
          // Words' two slips open flashcards.
          ...(only ? { only, asCards: true } : {}),
        }),
      );
    },
    enabled: on,
    // A show reads them only when something can have changed them.
    staleTime: keepWhileSame,
  });
  const { isFetching, isError, refetch } = query;
  const fresh = freshOf(client, queryKey, query);
  // Marked old in view, as at 4:00: read again, once, and not after a failure.
  const askAgain = on && fresh === "old" && !isFetching && !isError;
  useEffect(() => {
    if (askAgain) void refetch({ cancelRefetch: false });
  }, [askAgain, refetch]);
  return {
    slips: query.data,
    // Not asked yet: whether they still stand is not known.
    fresh: fresh === "now" && !on ? "again" : fresh,
    error: isError && !isFetching ? (query.error ?? new Error("")) : null,
    retry: () => void refetch(),
  };
}
