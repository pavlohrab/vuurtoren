import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { LESSON_SIZE, nextStudyDayStart } from "@app/core";
import { dutchVoiceAvailable, useDutchVoice } from "../practice/speech.js";
import { useServices } from "../services/context.js";
import { lessonSizeOf } from "../services/todayInput.js";
import type { CountedOverview, LessonAsk } from "../services/types.js";
import { readStartOptions } from "./practiceOptions.js";
import { keepWhileSame, noted } from "./practice/stands.js";

const COUNTS = ["practice", "overview"];
/** The lesson is counted after this at the latest, also while the screen still loads. */
const DRAWN_MS = 3000;

/** Resolves when what the screen asked for is there and drawn. */
async function screenDrawn(client: QueryClient): Promise<void> {
  const cache = client.getQueryCache();
  const loading = () =>
    client.isFetching({ predicate: (q) => COUNTS.some((k, i) => q.queryKey[i] !== k) }) > 0;
  const painted = () => new Promise<void>((resolve) => setTimeout(resolve, 50));
  const until = Date.now() + DRAWN_MS;
  // What came in can ask for more: look again after it is drawn.
  for (await painted(); loading() && Date.now() < until; await painted())
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stop();
        resolve();
      };
      const timer = setTimeout(done, until - Date.now());
      const stop = cache.subscribe(() => void (loading() || done()));
    });
}

/** Without the numbers, for other options than they were counted with. */
function uncounted(o: CountedOverview | undefined): CountedOverview | undefined {
  if (!o) return undefined;
  const waitingBySkill = o.waitingBySkill ?? o.dueBySkill;
  const rest = { ...o, ...(waitingBySkill ? { waitingBySkill } : {}), counting: true };
  for (const k of ["due", "dueBySkill", "more", "tomorrow"] as const) delete rest[k];
  return rest;
}

/**
 * Today's exercises, counted for the lesson the Start button gives: with the length and skills
 * last chosen, and no listening without a Dutch voice. Every place that says the number uses this
 * one query. The lesson is made in the background, so the data comes in parts: `due` is left out
 * until it is known.
 */
export function usePracticeOverview({
  options,
  live = false,
  ...query
}: {
  options?: Required<Pick<LessonAsk, "size" | "skills">>;
  /** Count again on a visit after something was written, and when the study day ends. */
  live?: boolean;
  enabled?: boolean;
} = {}) {
  const services = useServices();
  const client = useQueryClient();
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => services.getSettings(),
    enabled: !options,
  });
  const chosen = options?.skills ?? readStartOptions().skills;
  const size = options?.size ?? (settings.data ? lessonSizeOf(settings.data) : LESSON_SIZE);
  // While the voice check runs only the lesson waits for it. A no asks again without listening.
  const voice = useDutchVoice();
  const skills = voice === false ? chosen.filter((s) => s !== "listening") : chosen;
  // As Start asks it: Listening is out because of the device, and the learner chose nothing.
  const ask = { size, skills, ...(voice === false ? { noVoice: true } : {}) };
  const queryKey = [...COUNTS, size, [...skills].sort().join(), voice === false];
  return useQuery<CountedOverview>({
    queryKey,
    queryFn: (context): Promise<CountedOverview> => {
      const { signal } = context;
      const count = () =>
        services.practiceOverview(ask, {
          signal,
          when: async () => {
            const ok = await client.ensureQueryData({
              queryKey: ["dutch-voice"],
              queryFn: () => dutchVoiceAvailable(),
            });
            await screenDrawn(client);
            if (!ok && skills.includes("listening")) throw new Error("Counted without listening");
          },
          onPart: (part) => {
            if (!signal.aborted) client.setQueryData<CountedOverview>(queryKey, part);
          },
        });
      return noted(context, count, (o) => o.nextDueAt ?? Infinity);
    },
    placeholderData: uncounted,
    staleTime: live ? keepWhileSame : 60_000,
    refetchInterval: ({ state }) => {
      if (!live || !state.data) return false;
      const now = Date.now();
      const next = Math.min(state.data.nextDueAt ?? Infinity, nextStudyDayStart(now));
      return Math.max(1000, next - now + 100);
    },
    ...query,
    // Counted with the size of the settings, so not before they are read.
    enabled: (query.enabled ?? true) && (!!options || !settings.isPending),
  });
}
