/**
 * /lesson: the day's lesson, the one that Today's card describes. After the day's list `?due=1` is
 * a lesson of more words that are due, and `?more=1` one of more new words.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState } from "react";
import { type Exercise, UNGRADED } from "@app/core";
import {
  Button,
  ComputerFrameContext,
  PageSheet,
  PhoneSheet,
  shortcutBlocked,
  useToast,
} from "@app/ui";
import { useSoundUnlock } from "../../practice/feel.js";
import { dutchVoiceAvailable, noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import type { Before } from "../../services/todayTypes.js";
import type { AppServices, TodayLesson, TodayView } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { NEW_TEXTS } from "../../texts050.js";
import { TODAY_KEY, todayQuery } from "../../todayQuery.js";
import { answersSaved } from "../answerSaves.js";
import { isPlanned, lessonCounts, rightFirst } from "../lessonCounts.js";
import { lessonFinished } from "../lessonToday.js";
import { readStartOptions } from "../practiceOptions.js";
import {
  cameBackToLesson,
  clearLesson,
  type LiveLesson,
  liveLesson,
  rememberLessonEntry,
} from "../practiceReturn.js";
import type { Answered, SessionState } from "../practiceSession.js";
import { useWordInspector } from "../useWordInspector.js";
import { DaySummary } from "./DaySummary.js";
import { useLeaveLesson } from "./leave.js";
import { LessonWaiting } from "./LessonWaiting.js";
import { offSkills, useLessonSaved } from "./prepare.js";
import { Session } from "./Session.js";
import { BackLink, backFor, type BackTo, Summary } from "./Summary.js";

type Which = "day" | "due" | "more";
/** Under this a lesson is kept; no list of words has this name. */
const keyOf = (which: Which) => `\u0000${which}`;

type Kept = LiveLesson<Exercise, Answered>;
/** The day's lesson as it began: its place in the day, and whether the day counted by then. */
interface Began {
  day: TodayLesson;
  counted: boolean;
}
/** How long the end waits for the day before it shows without it (ms). */
const SOON = 300;
/** Kept with the lesson in memory, for coming back to its second goes, which no list knows of. */
let began: Began | null = null;

type DayPhase =
  | { name: "loading" }
  | { name: "failed"; error: unknown }
  | {
      name: "session";
      exercises: Exercise[];
      before: Before;
      resume?: Kept;
      noVoice?: boolean;
      day?: Began | undefined;
    }
  /** The last answers are being saved, and the day is read. */
  | { name: "ending" }
  | {
      name: "day-done";
      state: SessionState;
      lesson: TodayLesson;
      /** Undefined while it is read; null when it could not be. */
      view: TodayView | null | undefined;
      counted: boolean;
      countedNow: boolean;
      ahead: TodayView | null;
    }
  | {
      name: "summary";
      answered: Answered[];
      skipped: number;
      unchecked: number;
      newOnly: boolean;
      counts: { total: number; right: number };
      ms: number;
    };

/** Its own exercises without an answer. One that is open for Try again has had its answer. */
const openOf = ({ exercises, index, answered }: Kept) =>
  exercises
    .slice(index)
    .filter((x) => isPlanned(x) && !answered.some((a) => a.exercise.id === x.id));

/** Whether the lesson kept in memory has open what the day has open, and as much of it done. */
function sameLesson(kept: Kept, { exercises, before }: TodayLesson): boolean {
  const asks = (of: readonly Exercise[]) =>
    of
      .filter((e) => !UNGRADED.has(e.kind))
      .map((e) => e.planRefs?.join() ?? e.key)
      .sort()
      .join("\n");
  const answered = kept.answered.filter((a) => isPlanned(a.exercise)).length;
  return kept.before.done + answered === before.done && asks(openOf(kept)) === asks(exercises);
}

export function LessonPage() {
  const { due, more } = useSearch({ from: "/lesson" });
  const which: Which = due ? "due" : more ? "more" : "day";
  return <Lesson key={which} which={which} />;
}

function Lesson({ which }: { which: Which }) {
  const { from, next: byChoice } = useSearch({ from: "/lesson" });
  const focusKey = keyOf(which);
  const entry = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const services = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const inspector = useWordInspector("reading");
  const computer = useContext(ComputerFrameContext);
  const leave = useLeaveLesson();
  const toast = useToast();
  const saved = useLessonSaved();
  useSoundUnlock();
  const [phase, setPhase] = useState<DayPhase>({ name: "loading" });
  const [run, setRun] = useState(0);
  const startedAt = useRef(0);
  /** The day as Today said it when the lesson began, for the room its end will need. */
  const ahead = useRef<TodayView | null>(null);
  const cameBack = useRef(cameBackToLesson(entry));
  // Once, as on Practice.
  useEffect(() => rememberLessonEntry(undefined), []);

  useEffect(() => {
    let here = true;
    const read = async (): Promise<DayPhase | null> => {
      // An answer of the lesson that was just left still counts.
      await answersSaved();
      const kept = liveLesson<Exercise, Answered>(focusKey);
      // Back from a grammar page with only second goes left, which no list knows of. A lesson after
      // the list goes on as it was: its next one has other words.
      if (kept && cameBack.current && (which !== "day" || openOf(kept).length === 0))
        return {
          name: "session",
          exercises: kept.exercises,
          before: kept.before,
          resume: kept,
          day: which === "day" ? (began ?? undefined) : undefined,
        };
      const [ai] = await Promise.all([
        client
          .ensureQueryData({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() })
          .catch(() => null),
        // Known once this has looked, so that no exercise falls out of a running lesson.
        dutchVoiceAvailable(),
      ]);
      const off = offSkills();
      const noVoice = noVoiceNow();
      const opts = {
        noVoice,
        ...(ai?.configured && readStartOptions().ai ? { aiSentences: true } : {}),
        ...(off.length ? { off } : {}),
      };
      if (which !== "day") {
        const exercises = await (which === "due"
          ? services.startMoreDue(opts)
          : services.startMoreWords(opts));
        return exercises.length
          ? { name: "session", exercises, before: { done: 0, right: 0 } }
          : null;
      }
      // The list that Today showed is this lesson's. Without Today the day is asked once, before
      // the lesson. A look after it could make the list again.
      ahead.current ??= client.getQueryData<TodayView | null>(TODAY_KEY) ?? null;
      if (!ahead.current)
        void client.ensureQueryData(todayQuery(services, client)).then(
          (view) => {
            ahead.current ??= view;
          },
          () => {},
        );
      // Before the lesson, so that its end can say when the day began to count.
      const counted = await dayCounts(services);
      const day = await services.startToday(opts);
      if (!day?.exercises.length) return null;
      // Left in this run of the app: with the second goes that were still to come.
      if (kept && sameLesson(kept, day)) {
        began = { day, counted: began?.counted ?? counted };
        return {
          name: "session",
          exercises: kept.exercises,
          before: kept.before,
          resume: kept,
          day: began,
        };
      }
      began = { day, counted };
      return {
        name: "session",
        exercises: day.exercises,
        before: day.before,
        day: began,
        // Said at the start of a lesson that would have had listening.
        noVoice:
          noVoice &&
          day.before.done === 0 &&
          day.lesson.step === "words" &&
          !off.includes("listening"),
      };
    };
    /** What the end needs, read while the lesson runs so that the end has it. */
    const readAhead = () => {
      void client.prefetchQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
      void client.prefetchQuery({ queryKey: ["firstWeek"], queryFn: () => services.firstWeek() });
    };
    read().then(
      (next) => {
        if (!here) return;
        if (next?.name === "session" && which === "day") readAhead();
        startedAt.current = Date.now();
        if (next) setPhase(next);
        else if (byChoice && which === "day")
          // The day is finished: what Today offers then, the words that are still due.
          void navigate({
            to: "/lesson",
            search: { due: "1", ...(from ? { from } : {}), next: "1" },
            replace: true,
          });
        else if (which === "more" && from === "words") {
          // Learn new words of Words found none: back there, with the sentence.
          toast(NEW_TEXTS.nothingHere);
          leave();
        } else if (byChoice)
          void navigate({ to: "/practice", search: { start: "1" }, replace: true });
        else void navigate({ to: "/", replace: true });
      },
      (error: unknown) => {
        if (here) setPhase({ name: "failed", error });
      },
    );
    return () => {
      here = false;
    };
  }, [services, client, navigate, run, which, focusKey, byChoice, from, leave, toast]);

  /** Makes the lesson, again or the next one. */
  const make = () => {
    setPhase({ name: "loading" });
    setRun((n) => n + 1);
  };
  /** The page of a day's lesson comes when its answers are saved, with the day as it is then. */
  const endDay = async (state: SessionState, { day, counted }: Began) => {
    setPhase({ name: "ending" });
    await answersSaved();
    const read = () => services.today({ noVoice: noVoiceNow() }).catch(() => null);
    const done = {
      name: "day-done",
      state,
      lesson: day,
      counted,
    } as const;
    let shown = false;
    const show = (view: TodayView | null | undefined, counts: boolean) => {
      const next = { ...done, view, countedNow: !counted && counts, ahead: ahead.current };
      if (!shown) setPhase(next);
      else setPhase((p) => (p.name === "day-done" && p.state === state ? next : p));
      shown = true;
    };
    const first = Promise.all([read(), dayCounts(services)]);
    const late = setTimeout(() => show(undefined, false), SOON);
    const [view, counts] = await first;
    clearTimeout(late);
    show(view, counts);
    if (!view?.counting) return;
    await services.todayCounted().catch(() => {});
    show(await read(), counts);
  };

  if (phase.name === "ending")
    return (
      <div className="page page--list practice" aria-busy>
        {/* A phone goes from the lesson's sheet to the end's with no page without one between. */}
        {computer ? null : <PhoneSheet className="ld-ending" />}
      </div>
    );
  if (phase.name === "loading")
    return (
      <div className="page page--list practice">
        <LessonWaiting title="Lesson" onLeave={() => void leave()} />
      </div>
    );
  if (phase.name === "failed") {
    const failure = (
      <ErrorNotice error={phase.error} title="The lesson could not be prepared." onRetry={make} />
    );
    return (
      // On a computer the sheet lays the page out, as it does the other states. The lesson's own
      // column would add its gap beside the sheet's.
      <div
        className={computer ? "page page--list" : "page page--list practice"}
        // The notice has the look that it has on the other pages.
        data-look={computer ? "0.5" : undefined}
      >
        <PageSheet
          title="Lesson"
          // A lesson has no menus: this is the way out.
          back={<EscBack back={backFor(from) ?? { to: "/", label: "Back to Today" }} />}
          phone={failure}
          // On a computer it stands in the sheet.
          notice={computer ? failure : undefined}
        />
      </div>
    );
  }
  return (
    <div className="page page--list practice">
      {phase.name === "session" ? (
        <Session
          exercises={phase.exercises}
          before={phase.before}
          resume={phase.resume}
          // What can't be heard here was left out before the lesson began.
          listening
          noVoice={phase.noVoice}
          title="Lesson"
          focusKey={focusKey}
          onFinish={(answered, skipped, state) => {
            clearLesson();
            saved(answered);
            if (phase.day) {
              services.finishDayLesson?.(phase.day.day.lesson.index);
              if (answered.length > 0) lessonFinished(phase.day.day.lesson.index);
              return void endDay(state, phase.day);
            }
            setPhase({
              name: "summary",
              answered,
              skipped,
              unchecked: state.unchecked,
              newOnly: state.exercises.every((x) => x.kind === "meet"),
              counts: { total: lessonCounts(state).answered, right: rightFirst(state) },
              ms: Date.now() - startedAt.current,
            });
          }}
          onLeft={(answered) => {
            if (answered.length > 0) saved(answered);
          }}
          onLeave={() => void leave()}
          inspector={inspector}
        />
      ) : phase.name === "day-done" ? (
        <div className="practice-done">
          <DaySummary
            state={phase.state}
            lesson={phase.lesson}
            view={phase.view}
            ahead={phase.ahead}
            counted={phase.counted}
            countedNow={phase.countedNow}
            onNext={() => {
              // What this end read is what was said of the next lesson.
              ahead.current = phase.view ?? null;
              make();
            }}
          />
        </div>
      ) : (
        <div className="practice-done">
          <Summary
            inspector={inspector}
            answered={phase.answered}
            skipped={phase.skipped}
            unchecked={phase.unchecked}
            newOnly={phase.newOnly}
            counts={phase.counts}
            empty={false}
            origin={from}
            ms={phase.ms}
            onAgain={() => void navigate({ to: "/practice", search: {} })}
            // On a computer it stands with the other ways on, beside the words.
            more={which === "due" && computer ? <NextDue onStart={make} /> : null}
          />
          {which === "due" && !computer ? <NextDue onStart={make} /> : null}
        </div>
      )}
      {inspector.portal}
    </div>
  );
}

/** At the end of a lesson of more due words: the next ones, while there are any. */
function NextDue({ onStart }: { onStart: () => void }) {
  const services = useServices();
  const due = useQuery({
    queryKey: ["moreToday", "end"],
    queryFn: () => answersSaved().then(() => services.moreDue()),
    // What the lesson before this one left is not shown.
    gcTime: 0,
  });
  if (!due.data) return null;
  return (
    <div className="practice-next-due" data-look="0.5">
      <Button size="lg" onClick={onStart}>
        {NEW_TEXTS.moreDue(due.data.refs.length)}
      </Button>
      <p className="k-hint">{NEW_TEXTS.moreDueHint}</p>
    </div>
  );
}

/** Whether today counts. False where it can't be read. */
const dayCounts = async (services: AppServices): Promise<boolean> =>
  (await services.todayCounts?.().catch(() => null))?.counts ?? false;

/** The way out of a lesson that could not be prepared, by Esc too. */
function EscBack({ back }: { back: BackTo }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.repeat || shortcutBlocked(e)) return;
      e.preventDefault();
      // The head styles a link that is its own child, so it stands there unwrapped.
      document.querySelector<HTMLElement>(".page .k-pagehead-back > a")?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return <BackLink back={back} quiet />;
}
