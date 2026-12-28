/** Review without a card: the page when nothing is due, and the end after the last card. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { studyDayStart } from "@app/core";
import {
  Button,
  ComputerFrameContext,
  PageSheet,
  PhoneSheet,
  RESULT_RESTS,
  shortcutBlocked,
} from "@app/ui";
import { plural } from "../../format.js";
import { play as playSound, useFeel } from "../../practice/feel.js";
import { noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import { answersSaved } from "../answerSaves.js";
import { UpLink } from "../../shell/UpLink.js";
import { NEW_TEXTS } from "../../texts050.js";
import { todayQuery } from "../../todayQuery.js";
import { useFirstWeek } from "../today/useMoreToday.js";
import { ChangeLevel } from "./ChangeLevel.js";
import "../lesson/lessonDone.css";

/** Where the × and the end go: back to Today, else to Words. */
export function reviewHome(from: string | undefined) {
  return from === "today"
    ? ({ to: "/", label: "Back to Today", short: "Today" } as const)
    : ({ to: "/words", label: "Back to Words", short: "Words" } as const);
}

/** When the next card comes, said from `now`; nothing when none is to come. */
export function dueLine(at: number | null, now: number): string | null {
  if (at === null || at <= now) return null;
  // Whole study days apart: a day of 23 or 25 hours rounds to one.
  const days = Math.round((studyDayStart(at) - studyDayStart(now)) / 86_400_000);
  if (days === 0) {
    const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return `The next one is due at ${time}.`;
  }
  // A card of 2:00 on Friday belongs to Thursday's study day.
  const day = new Date(studyDayStart(at));
  return NEW_TEXTS.nextDueOn(
    days < 7
      ? day.toLocaleDateString("en-GB", { weekday: "long" })
      : day.toLocaleDateString("en-GB", { day: "numeric", month: "long" }),
  );
}

interface Ways {
  from: string | undefined;
  /** Changes with every reading of the queue, so the due words are asked again. */
  readAt: number;
  onDue: (ids: number[]) => void;
  onNew: () => void;
  onLearning: () => void;
}

/** The words that are due after Today's list, as cards. The page does not wait for them. */
function useMoreDue(readAt: number) {
  const services = useServices();
  return useQuery({
    queryKey: ["review", "moreDue", readAt],
    queryFn: () => services.moreDueCards(),
    gcTime: 0,
    retry: false,
  });
}

/** The day after the last answer. Undefined while it is asked, null when it can't be said. */
function useDayNow(readAt: number) {
  const services = useServices();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["review", "dayNow", readAt],
    queryFn: async () => {
      await answersSaved();
      return qc
        .fetchQuery({ ...todayQuery(services, qc), staleTime: 0, retry: false })
        .catch(() => null);
    },
    gcTime: 0,
    retry: false,
  }).data;
}

/**
 * Whether Today would offer new words now (244): the answer about due words is there and says none
 * is left, and no new word was begun after the list today. Undefined while that is asked.
 */
function useOffersNew(due: ReturnType<typeof useMoreDue>, readAt: number) {
  const services = useServices();
  const { data, isPending } = useQuery({
    queryKey: ["review", "moreNew", readAt],
    queryFn: () => services.slips("today", { noVoice: noVoiceNow(), only: "more" }),
    enabled: due.data?.length === 0,
    gcTime: 0,
    retry: false,
  });
  if (due.data?.length !== 0) return due.isPending ? undefined : false;
  return isPending ? undefined : !!data?.more && !data.more.usedToday;
}

/**
 * The way back, then more cards: words that are due after Today's list, and only when none is left
 * new words, while Today offers them. The words you are learning stand only where nothing else is
 * offered, and not after extra new words, so at most two ways are on the page. With `dueFirst` the
 * due words lead, as on Today. `main` has the filled button, which a phone has on its sheet.
 * While flashcards of Today's list are open no more words are offered: they come first.
 */
function useActions({
  from,
  onDue,
  onNew,
  onLearning,
  readAt,
  due,
  day,
  dueFirst,
  enter,
  afterNew,
}: Ways & {
  due: ReturnType<typeof useMoreDue>;
  day: ReturnType<typeof useDayNow>;
  /** The cards that ended were extra new words. */
  afterNew: boolean;
  dueFirst?: boolean;
  enter?: ReactNode;
}) {
  const offersNew = useOffersNew(due, readAt);
  // Not known yet counts as open, so no offer shows and then goes.
  const open =
    day === undefined || !!day?.parts.some((p) => p.kind === "cards" && p.done < p.total);
  const nothingElse = offersNew === false && !due.data?.length;
  const home = reviewHome(from);
  const search = (more: "new" | "learning" | "due") => ({ more, ...(from ? { from } : {}) });
  const ids = open ? [] : (due.data ?? []);
  const lead = dueFirst && ids.length > 0;
  const back = (
    <Link to={home.to} className={`k-btn k-btn--${lead ? "secondary" : "primary"} k-btn--lg`}>
      {home.label}
      {enter}
    </Link>
  );
  const dueCards =
    ids.length > 0 ? (
      <>
        <Link
          to="/review"
          search={search("due")}
          className={`k-btn k-btn--${lead ? "primary" : "secondary"} k-btn--lg`}
          onClick={() => onDue(ids)}
        >
          {NEW_TEXTS.moreDue(ids.length)}
        </Link>
        <p className="review-end-hint">{NEW_TEXTS.moreDueHint}</p>
      </>
    ) : offersNew && !open ? (
      <Link
        to="/review"
        search={search("new")}
        className="k-btn k-btn--secondary k-btn--lg"
        onClick={onNew}
      >
        Continue with new words
      </Link>
    ) : null;
  const learning =
    !afterNew && !open && nothingElse ? (
      <Link
        to="/review"
        search={search("learning")}
        className="k-btn k-btn--secondary k-btn--lg"
        onClick={onLearning}
      >
        Continue with words you are learning
      </Link>
    ) : null;
  return lead
    ? {
        main: dueCards,
        rest: (
          <>
            {back}
            {learning}
          </>
        ),
      }
    : {
        main: back,
        rest: (
          <div className="review-end-more">
            {dueCards}
            {learning}
          </div>
        ),
      };
}

/** An undo that could not be saved, with no card to show it under. */
type UndoFailed = { text: string; onRetry: () => void } | undefined;

export function UndoNotice({ failed }: { failed: UndoFailed }) {
  return failed ? (
    <>
      <p className="error-text review-error" role="alert">
        {failed.text}
      </p>
      <Button variant="secondary" onClick={failed.onRetry}>
        Try again
      </Button>
    </>
  ) : null;
}

/** Nothing due: a page of its own, with the app around it. */
export function EmptyReview({
  away,
  nextDue,
  onUndo,
  undoFailed,
  afterNew,
  ...ways
}: Ways & {
  /** The cards that ended were extra new words. */
  afterNew: boolean;
  /** Said when words wait for the server: some cards are due then, and can't be shown. */
  away: ReactNode;
  nextDue: number | null;
  onUndo: (() => void) | undefined;
  undoFailed: UndoFailed;
}) {
  const home = reviewHome(ways.from);
  const next = dueLine(nextDue, ways.readAt);
  const due = useMoreDue(ways.readAt);
  // With due words left the line would not be true, so it waits for them.
  const none = !due.isPending && !due.data?.length;
  const computer = useContext(ComputerFrameContext);
  const day = useDayNow(ways.readAt);
  const { main, rest } = useActions({ ...ways, due, day, afterNew, dueFirst: true });
  const top = (
    <>
      {away ??
        (none ? (
          <p className="review-none-line">No cards are due now.{next ? ` ${next}` : ""}</p>
        ) : null)}
      <UndoNotice failed={undoFailed} />
    </>
  );
  return (
    <div className="page review-none" data-look="0.5">
      <PageSheet
        title="Review"
        back={
          <UpLink to={home.to}>
            <ArrowLeft size={14} aria-hidden /> {home.short}
          </UpLink>
        }
        action={
          onUndo ? (
            <Button variant="ghost" onClick={onUndo}>
              Undo
            </Button>
          ) : undefined
        }
        next={
          <>
            {top}
            <div className="review-end-actions">
              {main}
              {rest}
            </div>
          </>
        }
        phone={
          <>
            {top}
            <div className="review-end-actions">{main}</div>
          </>
        }
      >
        {computer ? null : <div className="review-end-actions">{rest}</div>}
      </PageSheet>
    </div>
  );
}

/** After the last card. */
export function ReviewEnd({
  answers,
  waiting,
  undoFailed,
  afterNew,
  ...ways
}: Ways & {
  answers: number;
  waiting: number;
  undoFailed?: UndoFailed;
  /** The cards that ended were extra new words. */
  afterNew: boolean;
}) {
  const due = useMoreDue(ways.readAt);
  useEffect(() => {
    if (answers > 0 && waiting === 0) playSound("done");
    // Once, when the end comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // On a computer as at the end of a lesson: the title has the focus, and Enter goes back.
  const computer = useContext(ComputerFrameContext);
  const keys = useFeel().keysForAnswers;
  const end = useRef<HTMLElement>(null);
  const [cameAt] = useState(() => performance.now());
  const focused = useRef(false);
  useEffect(() => {
    if (!computer) return;
    // Once: a window that changes its frame leaves the focus where the learner put it.
    if (!focused.current) end.current?.querySelector("h1")?.focus({ preventScroll: true });
    focused.current = true;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || shortcutBlocked(e)) return;
      if (e.target instanceof Element && e.target.closest("button,a,input")) return;
      e.preventDefault();
      if (performance.now() < cameAt + RESULT_RESTS) return;
      end.current?.querySelector<HTMLElement>(".k-btn--primary")?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [computer, cameAt]);
  const day = useDayNow(ways.readAt);
  const firstWeek = useFirstWeek(!!day?.progress.finished);
  const { main, rest } = useActions({
    ...ways,
    due,
    day,
    afterNew,
    enter:
      computer && keys ? (
        <kbd className="k-key" aria-hidden>
          Enter
        </kbd>
      ) : null,
  });
  return (
    <section className="review-end" aria-labelledby="review-end-title" ref={end}>
      <PhoneSheet>
        <div className="ld-top">
          <h1 id="review-end-title" className="review-end-title" tabIndex={-1}>
            {/* Lessons can still be open on Today, so it names the review. */}
            {waiting > 0 ? "Almost done" : "Your review is done"}
          </h1>
          {answers || waiting > 0 ? (
            <p className="review-end-lede">
              {answers ? `${plural(answers, "answer")} in this review. ` : null}
              {waiting > 0
                ? `${plural(waiting, "card")} you missed ${waiting === 1 ? "comes" : "come"} back in a few minutes.`
                : null}
            </p>
          ) : null}
          <UndoNotice failed={undoFailed} />
        </div>
        <div className="review-end-actions">{main}</div>
      </PhoneSheet>
      <div className="review-end-actions">{rest}</div>
      {day?.progress.finished && firstWeek ? <ChangeLevel /> : null}
    </section>
  );
}
