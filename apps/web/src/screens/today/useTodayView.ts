/** The day as Today shows it, which of its two cards stands first, and when it is read again. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useDutchVoice } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY, TODAY_KEYS, todayQuery, voiceChanged } from "../../todayQuery.js";

/** How often numbers that are not there yet are asked for in a row, and the time between, ms. */
const LOOKS = 5;
const LATER_MS = 3000;
/** How long a day that is there waits for the order of the cards, ms. */
const ORDER_MS = 400;

/** Nothing to open and not finished: the server is still asked about the words that are left. */
const unsure = (view: TodayView) => view.next === null && !view.counting && !view.progress.finished;
const isOpen = (view: TodayView | null | undefined) => !!view && (view.counting || unsure(view));

/**
 * The day has a lesson, or a list that is still made: it can be empty for now, which is not a day
 * with nothing to do.
 */
export const hasLesson = (view: TodayView | null | undefined): boolean =>
  !!view && (view.next !== null || view.counting);

export function useTodayView() {
  const services = useServices();
  const qc = useQueryClient();
  const query = useQuery({ ...todayQuery(services, qc), refetchOnMount: "always" });
  // A day marked old while the page was away is not shown before it is read again.
  const [old] = useState(() => qc.getQueryState(TODAY_KEY)?.isInvalidated ?? false);
  const view = old && !query.isFetchedAfterMount ? undefined : query.data;

  // What a lesson can ask goes by the voice, so another answer about it is another day.
  const voice = useDutchVoice();
  useEffect(() => {
    if (voice !== undefined && voiceChanged(qc)) void qc.invalidateQueries({ queryKey: TODAY_KEY });
  }, [voice, qc]);

  // What is not known yet comes with a new look. A look can start a question of its own, so one
  // is not always enough; after a few the page waits for its next show.
  const open = isOpen(view);
  const [shows, setShows] = useState(0);
  // The looks are used up and the day is still unsure.
  const [spent, setSpent] = useState(false);
  useEffect(() => {
    if (!open) return;
    let here = true;
    void (async () => {
      for (let look = 0; look < LOOKS; look++) {
        const now = qc.getQueryData<TodayView | null>(TODAY_KEY);
        if (!isOpen(now)) return;
        if (now?.counting) await services.todayCounted().catch(() => undefined);
        if (look > 0 || !now?.counting) await new Promise((done) => setTimeout(done, LATER_MS));
        if (!here) return;
        await qc.invalidateQueries({ queryKey: TODAY_KEY });
        if (!here) return;
      }
      const left = qc.getQueryData<TodayView | null>(TODAY_KEY);
      if (left && unsure(left)) setSpent(true);
    })();
    return () => {
      here = false;
      setSpent(false);
    };
  }, [open, shows, services, qc]);

  // An unsure day keeps what the page showed of it last.
  const [kept, setKept] = useState<TodayView | null>(null);
  if (view && view !== kept && !unsure(view)) setKept(view);
  const sameDay = kept?.plan.dayEnd === view?.plan.dayEnd;
  const shown = view && unsure(view) ? (sameDay ? kept! : undefined) : view;

  const dayEnd = view?.plan.dayEnd;
  useEffect(() => {
    const readAll = () => {
      for (const queryKey of TODAY_KEYS) void qc.invalidateQueries({ queryKey });
      setShows((n) => n + 1);
    };
    const onShow = () => {
      if (document.visibilityState === "visible") readAll();
    };
    // A window that stayed in view overnight is never hidden.
    const onFocus = () => {
      if (dayEnd !== undefined && Date.now() >= dayEnd) readAll();
    };
    document.addEventListener("visibilitychange", onShow);
    addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      removeEventListener("focus", onFocus);
    };
  }, [qc, dayEnd]);

  // With nothing kept of an unsure day, the end of the looks is said like a failed read.
  const failed =
    (query.isError && view === undefined && !query.isFetching) || (spent && shown === undefined);
  return {
    /** Null without a list (words in Anki); undefined while there is nothing to show of the day. */
    view: shown,
    failed,
    loading: !failed && shown === undefined,
    first: useFirst(query.isFetchedAfterMount),
    /** Reads the day again, with all its looks. */
    retry: () => {
      setShows((n) => n + 1);
      void query.refetch();
    },
  };
}

type First = "lesson" | "reading";
const FIRST_KEY = ["todayFirst"];

/**
 * Which card stands first, set once for each visit, so that the cards never swap in front of
 * someone. Null until it is known. After `dayRead` it is waited for ORDER_MS, then it is the
 * lesson, and a later answer is for the next visit.
 */
function useFirst(dayRead: boolean): First | null {
  const services = useServices();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: FIRST_KEY, queryFn: () => services.todayFirst() });
  const [first, setFirst] = useState<First | null>(() => {
    // The answer of an earlier visit, but "reading" ends with a finished lesson.
    const before = qc.getQueryState<First>(FIRST_KEY);
    const old = before?.isInvalidated && before.data === "reading";
    return old ? null : (before?.data ?? null);
  });
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!dayRead) return;
    const timer = setTimeout(() => setWaited(true), ORDER_MS);
    return () => clearTimeout(timer);
  }, [dayRead]);
  if (first !== null) return first;
  const now =
    (query.isFetchedAfterMount ? query.data : undefined) ??
    (query.isError || waited ? "lesson" : null);
  if (now !== null) setFirst(now);
  return now;
}
