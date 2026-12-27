/**
 * How long Practice keeps what it read: until something is written (studyWrites.ts, and what
 * learnerData.ts marks old), the server for texts goes or comes back, or the clock changes it.
 */
import type { Query, QueryClient } from "@tanstack/react-query";
import { nextStudyDayStart } from "@app/core";
import { degradedEntries } from "../../services/degraded.js";
import { isWriting, writesSoFar } from "../../services/studyWrites.js";
import { isSaving } from "../answerSaves.js";

/** Read again after this in any case, for what no count sees (ms). */
const KEEP_MS = 5 * 60_000;

interface Read {
  writes: number;
  noServer: boolean;
  /** The study day it is of, by its end. */
  dayEnd: number;
  /** When a word becomes due that changes it. */
  until: number;
}
const reads = new WeakMap<object, Read>();

const noServer = () => degradedEntries().some((e) => e.source === "nlp");

/**
 * Reads with `read` and notes what the answer goes by, as it was when the read began: a write
 * during the read can be in it or not. An answer that is dropped notes nothing.
 */
export async function noted<T>(
  { client, queryKey, signal }: Pick<QueryContext, "client" | "queryKey" | "signal">,
  read: () => Promise<T>,
  /** Until when it stands by the clock. */
  until: (data: T) => number = () => Infinity,
): Promise<T> {
  const now = {
    writes: writesSoFar(),
    noServer: noServer(),
    dayEnd: nextStudyDayStart(Date.now()),
  };
  const data = await read();
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (query && !signal.aborted) reads.set(query, { ...now, until: until(data) });
  return data;
}
interface QueryContext {
  client: QueryClient;
  queryKey: readonly unknown[];
  signal: AbortSignal;
}

/** `staleTime` of a query that reads with `noted`. */
export function keepWhileSame<T>(query: Query<T, Error, T, readonly unknown[]>): number {
  const read = reads.get(query);
  const now = Date.now();
  const same =
    read !== undefined &&
    !isSaving() &&
    !isWriting() &&
    read.writes === writesSoFar() &&
    read.noServer === noServer() &&
    read.dayEnd === nextStudyDayStart(now) &&
    now < read.until;
  return same ? KEEP_MS : 0;
}
