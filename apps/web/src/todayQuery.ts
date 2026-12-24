/** The one question for the day's plan, asked in the same way by Today and by the menus. */
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { noVoiceNow } from "./practice/speech.js";
import type { AppServices, TodayView } from "./services/types.js";

/** The query of the day's plan and how much of it is done. */
export const TODAY_KEY = ["today"];

/** What a finished day still offers, by the first part of its keys. */
export const MORE_KEY = "moreToday";

/** All that Today shows, by the first part of its keys. */
export const TODAY_KEYS: readonly string[][] = [
  TODAY_KEY,
  ...[
    "todayFirst",
    "todayHistory",
    "slips",
    "news",
    "weather",
    "wordsGoal",
    "tomorrowDue",
    "postcard",
    "lastPart",
    "route",
  ].map((key) => [key]),
];

/** What the last question said about the voice. */
const saidNoVoice = new WeakMap<QueryClient, boolean>();

export const todayQuery = (services: AppServices, qc: QueryClient) =>
  queryOptions({
    queryKey: TODAY_KEY,
    queryFn: () => {
      const noVoice = noVoiceNow();
      saidNoVoice.set(qc, noVoice);
      return services.today({ noVoice });
    },
  });

/**
 * The device said whether it has a Dutch voice. The day is read again when it was asked for with
 * another answer. On a finished day the button for more words is asked for with each reading, so a
 * new reading waits until that has its answer, and "no voice" needs none: the services looked for
 * the voice themselves and counted without it.
 */
export async function voiceTold(qc: QueryClient): Promise<void> {
  const noVoice = noVoiceNow();
  if (!saidNoVoice.has(qc) || saidNoVoice.get(qc) === noVoice) return;
  if (qc.getQueryData<TodayView | null>(TODAY_KEY)?.progress.finished) {
    if (noVoice) return void saidNoVoice.set(qc, noVoice);
    const asked = qc.getQueryCache().findAll({ queryKey: [MORE_KEY], fetchStatus: "fetching" });
    await Promise.allSettled(asked.map((q) => q.promise));
  }
  await qc.invalidateQueries({ queryKey: TODAY_KEY });
}
