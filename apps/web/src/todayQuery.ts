/** The one question for the day's plan, asked in the same way by Today and by the menus. */
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { noVoiceNow } from "./practice/speech.js";
import type { AppServices } from "./services/types.js";

/** The query of the day's plan and how much of it is done. */
export const TODAY_KEY = ["today"];

/** All that Today shows, by the first part of its keys. */
export const TODAY_KEYS: readonly string[][] = [
  TODAY_KEY,
  ...[
    "todayFirst",
    "todayHistory",
    "slips",
    "shelf",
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

/** The day was asked for with another answer about the voice than the one known now. */
export const voiceChanged = (qc: QueryClient): boolean =>
  saidNoVoice.has(qc) && saidNoVoice.get(qc) !== noVoiceNow();
