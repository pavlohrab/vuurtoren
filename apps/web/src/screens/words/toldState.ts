/**
 * What an action on a word's card means for the lists that are read already: their rows and the
 * words that count as known. They show it until the next read of them.
 */
import { type QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import type { InspectorEntry, WordRungRow } from "@app/core";
import { RUNGS } from "../../shell/todayBadge.js";
import type { WordRow } from "./wordsList.js";

const ROWS = ["words", "rows", "page"];
const LEVELS = ["words", "level-progress"];

/** How often the lists were told something. */
const TOLD = ["words-told"];
export const useTold = () =>
  useQuery<number>({ queryKey: TOLD, queryFn: skipToken, staleTime: Infinity }).data ?? 0;

type Told = Partial<Pick<WordRow, "state" | "hasCard" | "appLearning" | "pKnown">>;
interface Before {
  told: Told;
  credited: boolean;
}
/** What the lists said before the last action on a word, for Undo. */
const before = new WeakMap<QueryClient, Map<string, Before>>();

const rowOf = (qc: QueryClient, key: string) =>
  qc
    .getQueriesData<WordRow[]>({ queryKey: ROWS })
    .flatMap(([, rows]) => rows?.find((r) => r.key === key) ?? [])[0];

const toldOf = ({ state, hasCard, appLearning, pKnown }: WordRow): Told => ({
  state,
  hasCard,
  appLearning,
  pKnown,
});
const isCredited = (qc: QueryClient, key: string) =>
  !!qc.getQueryData<WordRungRow[]>(RUNGS)?.some((r) => r.key === key && r.credit >= 1);

function tell(qc: QueryClient, key: string, told: Told, credited: boolean | undefined) {
  qc.setQueriesData<WordRow[]>({ queryKey: ROWS }, (rows) =>
    rows?.some((r) => r.key === key)
      ? rows.map((r) => (r.key === key ? { ...r, ...told } : r))
      : rows,
  );
  // The rungs say which words count as known: to the list, the levels and the card.
  qc.setQueryData<WordRungRow[]>(RUNGS, (rungs) => {
    if (!rungs || credited === undefined || isCredited(qc, key) === credited) return rungs;
    const had = rungs.find((r) => r.key === key);
    const rest = rungs.filter((r) => r.key !== key);
    return [
      ...rest,
      { rank: null, use: false, ...had, key, credit: credited ? (1 as const) : (0 as const) },
    ];
  });
  // The last, so that whoever hears it finds the rest told.
  qc.setQueryData<number>(TOLD, (n = 0) => n + 1);
}

/** A list that was read before the save would bring the old state back. */
export async function forgetOldReads(qc: QueryClient) {
  await Promise.all([
    ...[ROWS, LEVELS].map((queryKey) => qc.cancelQueries({ queryKey })),
    // A first read of the rungs goes on: nothing shows yet that it could bring back.
    qc.cancelQueries({ queryKey: RUNGS, predicate: (q) => q.state.data !== undefined }),
  ]);
}

/** An action gave the word this state. */
export function tellLists(qc: QueryClient, key: string, change: "known" | "learning" | "ignored") {
  const row = rowOf(qc, key);
  if (!row) return;
  const of = before.get(qc) ?? new Map<string, Before>();
  before.set(qc, of.set(key, { told: toldOf(row), credited: isCredited(qc, key) }));
  tell(
    qc,
    key,
    { state: change, ...(change === "ignored" ? {} : { hasCard: true }) },
    change === "ignored" ? undefined : change === "known",
  );
}

/** Undo of the last action. Returns what tells the lists that it failed. */
export function tellUndone(qc: QueryClient, key: string): (() => void) | undefined {
  const was = before.get(qc)?.get(key);
  const row = rowOf(qc, key);
  if (!was || !row) return undefined;
  const now = toldOf(row);
  const credited = isCredited(qc, key);
  tell(qc, key, was.told, was.credited);
  return () => tell(qc, key, now, credited);
}

/** The state the word turned out to have, for an action that does not name it. */
export async function tellRead(
  qc: QueryClient,
  entry: InspectorEntry | null | undefined,
  creditRung: (key: string) => Promise<number>,
) {
  if (!entry || !rowOf(qc, entry.key)) return;
  const rung = await creditRung(entry.key).catch(() => null);
  const { state, appLearning, pKnown, anki } = entry;
  tell(
    qc,
    entry.key,
    { state, appLearning, pKnown, hasCard: anki.noteIds.length > 0 },
    rung === null ? undefined : rung >= 1,
  );
}
