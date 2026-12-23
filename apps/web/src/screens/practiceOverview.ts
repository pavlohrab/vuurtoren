import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { nextStudyDayStart } from "@app/core";
import { dutchVoiceAvailable } from "../practice/speech.js";
import { useServices } from "../services/context.js";
import type { LessonAsk } from "../services/types.js";
import { readStartOptions } from "./practiceOptions.js";

/**
 * Today's exercises, counted for the lesson the Start button gives: with the length and skills
 * last chosen, and no listening without a Dutch voice. Every place that says the number uses this
 * one query.
 */
export function usePracticeOverview({
  options = readStartOptions(),
  live = false,
  ...query
}: {
  options?: Required<LessonAsk>;
  /** Count again on every visit and when the study day ends. */
  live?: boolean;
  enabled?: boolean;
} = {}) {
  const services = useServices();
  const client = useQueryClient();
  const { size, skills } = options;
  return useQuery({
    queryKey: ["practice", "overview", size, [...skills].sort().join()],
    queryFn: async () => {
      const voice = await client.ensureQueryData({
        queryKey: ["dutch-voice"],
        queryFn: () => dutchVoiceAvailable(),
      });
      return services.practiceOverview({
        size,
        skills: skills.filter((s) => voice || s !== "listening"),
      });
    },
    placeholderData: keepPreviousData,
    staleTime: live ? 0 : 60_000,
    refetchInterval: ({ state }) => {
      if (!live || !state.data) return false;
      const now = Date.now();
      const next = Math.min(state.data.nextDueAt ?? Infinity, nextStudyDayStart(now));
      return Math.max(1000, next - now + 100);
    },
    ...query,
  });
}
