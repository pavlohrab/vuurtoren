/**
 * What this device remembers about the sentences of grammar topics: how many examples the server
 * had at the last look (for the count of fresh sentences) and which sentences a lesson showed in
 * the last 60 days. Neither is an event, so another device can repeat a sentence.
 */
import type { KeyValueStorage } from "@app/ai";
import { studyDayStart } from "@app/core";
import { contentHash } from "@app/db";

/** A sentence shown, and an answer given, count against a topic this long. */
export const TOPIC_MEMORY_MS = 60 * 86_400_000;

const READY_KEY = "vuurtoren.topicReady";
const USED_KEY = "vuurtoren.topicUsed";

type ByTopic = Record<string, Record<string, unknown> | undefined>;

/** The stored object, or an empty one when storage is blocked or holds something broken. */
function read(storage: KeyValueStorage | undefined, key: string): ByTopic {
  try {
    const raw = JSON.parse(storage?.getItem(key) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as ByTopic) : {};
  } catch {
    return {};
  }
}

function write(storage: KeyValueStorage | undefined, key: string, value: ByTopic): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: not remembered this time.
  }
}

/** Server examples of the topic at the last look, 0 before the first. */
export function serverExamples(storage: KeyValueStorage | undefined, topicId: string): number {
  const n = read(storage, READY_KEY)[topicId]?.["examples"];
  return typeof n === "number" && n > 0 ? n : 0;
}

/** Whether this device never had a count of any topic, so no server has answered it yet. */
export function neverCounted(storage: KeyValueStorage | undefined): boolean {
  return Object.keys(read(storage, READY_KEY)).length === 0;
}

/** When the server examples of the topic were last counted, null before the first time. */
export function countedAt(storage: KeyValueStorage | undefined, topicId: string): number | null {
  const at = read(storage, READY_KEY)[topicId]?.["at"];
  return typeof at === "number" ? at : null;
}

/**
 * Store what the server answered. `capped` means it gave as many as were asked for, so it may
 * have more: a short look (the ready check) then does not lower a higher count.
 */
export function rememberServerExamples(
  storage: KeyValueStorage | undefined,
  topicId: string,
  got: { count: number; capped: boolean },
  now: number,
): void {
  const examples = got.capped ? Math.max(got.count, serverExamples(storage, topicId)) : got.count;
  write(storage, READY_KEY, { ...read(storage, READY_KEY), [topicId]: { examples, at: now } });
}

const hashOf = (sentence: string) => contentHash(sentence.trim().replace(/\s+/g, " ")).slice(0, 16);

const recent = (day: unknown, now: number): boolean =>
  typeof day === "number" && studyDayStart(now) - day <= TOPIC_MEMORY_MS;

/** Was this sentence in a lesson of the topic in the last 60 days? Undefined when none was. */
export function usedSentences(
  storage: KeyValueStorage | undefined,
  topicId: string,
  now: number,
): ((sentence: string) => boolean) | undefined {
  const days = read(storage, USED_KEY)[topicId] ?? {};
  const hashes = new Set(Object.keys(days).filter((h) => recent(days[h], now)));
  return hashes.size ? (sentence) => hashes.has(hashOf(sentence)) : undefined;
}

/** The study day a sentence was last in a lesson of the topic, 0 when not in the last 60 days. */
export function usedDays(
  storage: KeyValueStorage | undefined,
  topicId: string,
  now: number,
): (sentence: string) => number {
  const days = read(storage, USED_KEY)[topicId] ?? {};
  return (sentence) => {
    const day = days[hashOf(sentence)];
    return recent(day, now) ? (day as number) : 0;
  };
}

/** The sentences of a lesson made now; days older than 60 are dropped. */
export function rememberUsed(
  storage: KeyValueStorage | undefined,
  topicId: string,
  sentences: readonly string[],
  now: number,
): void {
  const all = read(storage, USED_KEY);
  const day = studyDayStart(now);
  all[topicId] = { ...all[topicId], ...Object.fromEntries(sentences.map((s) => [hashOf(s), day])) };
  for (const [topic, days] of Object.entries(all)) {
    const kept = Object.entries(days ?? {}).filter(([, d]) => recent(d, now));
    if (kept.length) all[topic] = Object.fromEntries(kept);
    else delete all[topic];
  }
  write(storage, USED_KEY, all);
}
