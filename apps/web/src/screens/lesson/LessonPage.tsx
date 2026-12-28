/**
 * /lesson: the day's lesson, the one that Today's card describes. While a flashcard of the day is
 * open it sends on to Review, and so do the older addresses `?due=1` and `?more=1`: words that are
 * due and new words after the day's list are flashcards.
 */
import { useQueryClient } from "@tanstack/react-query";
import {
  type NavigateOptions,
  useNavigate,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { useContext, useEffect, useRef, useState } from "react";
import { type Exercise, studyDayStart, UNGRADED } from "@app/core";
import { LESSON_LOOKUP } from "@app/db";
import { ComputerFrameContext, PageSheet, PhoneSheet, shortcutBlocked, useToast } from "@app/ui";
import { useSoundUnlock } from "../../practice/feel.js";
import { dutchVoiceAvailable, noVoiceNow } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import { ServerUnreachableError } from "../../services/errors.js";
import type { Before } from "../../services/todayTypes.js";
import type { TodayLesson, TodayView } from "../../services/types.js";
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

/** Under this a lesson is kept; no list of words has this name. */
const DAY_KEY = "\u0000day";

type Kept = LiveLesson<Exercise, Answered>;
/** How long the end waits for the day before it shows without it (ms). */
const SOON = 300;
/** A lesson waits this long for the day, and then opens without it (ms). */
const DAY_WAIT = 2000;
/** Kept with the lesson in memory, for coming back to its second goes, which no list knows of. */
let began: TodayLesson | null = null;
/** The words looked up in a lesson, kept while the app is open, so that each is written down once. */
let looked = { lesson: "", keys: new Set<string>() };

const lookedIn = (day: TodayLesson) => `${studyDayStart(Date.now())}:${day.lesson.index}`;

/** Whether this is the first time that the word is looked up in this lesson. */
function firstLook(day: TodayLesson, key: string): boolean {
  const lesson = lookedIn(day);
  if (looked.lesson !== lesson) looked = { lesson, keys: new Set() };
  if (looked.keys.has(key)) return false;
  looked.keys.add(key);
  return true;
}

type DayPhase =
  | { name: "loading" }
  | { name: "failed"; error: unknown }
  | {
      name: "session";
      exercises: Exercise[];
      before: Before;
      resume?: Kept;
      noVoice?: boolean;
      day?: TodayLesson | undefined;
    }
  /** The last answers are being saved, and the day is read. */
  | { name: "ending" }
  | {
      name: "day-done";
      state: SessionState;
      lesson: TodayLesson;
      /** Undefined while it is read; null when it could not be. */
      view: TodayView | null | undefined;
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
  return due || more ? <MoreAsCards kind={due ? "due" : "new"} /> : <Lesson />;
}

const waits = (onLeave: () => void) => (
  <div className="page page--list practice">
    <LessonWaiting title="Lesson" onLeave={onLeave} />
  </div>
);

/** The older addresses for more words after the list. Without such words they lead where they did. */
function MoreAsCards({ kind }: { kind: "due" | "new" }) {
  const { from, next: byChoice } = useSearch({ from: "/lesson" });
  const services = useServices();
  const navigate = useNavigate();
  const leave = useLeaveLesson();
  const toast = useToast();
  useEffect(() => {
    let here = true;
    const look = async () => {
      await answersSaved();
      return (await (kind === "due" ? services.moreDueCards() : services.moreNewCards())).length;
    };
    // What can't be read is said by Review, with its Try again.
    const there = () => look().catch(() => 1);
    void there().then((words) => {
      if (!here) return;
      const go = (to: NavigateOptions) => void navigate({ ...to, replace: true });
      if (words > 0) go({ to: "/review", search: { more: kind, ...(from ? { from } : {}) } });
      else if (kind === "new" && from === "words") {
        // Learn new words of Words found none: back there, with the sentence.
        toast(NEW_TEXTS.nothingHere);
        leave();
      } else if (byChoice) go({ to: "/practice", search: { start: "1" } });
      else go({ to: "/" });
    });
    return () => {
      here = false;
    };
  }, [kind, from, byChoice, services, navigate, leave, toast]);
  return waits(() => void leave());
}

function Lesson() {
  const { from, next: byChoice } = useSearch({ from: "/lesson" });
  const entry = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const services = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<DayPhase>({ name: "loading" });
  const inspector = useWordInspector("reading", undefined, {
    onLookup: (key) => {
      if (phase.name !== "session" || !phase.day || !firstLook(phase.day, key)) return;
      services
        .recordLookup(LESSON_LOOKUP, key)
        .catch((e) => console.warn("The lookup was not saved.", e));
    },
  });
  const computer = useContext(ComputerFrameContext);
  const leave = useLeaveLesson();
  const saved = useLessonSaved();
  useSoundUnlock();
  const [run, setRun] = useState(0);
  const startedAt = useRef(0);
  /** The day as Today said it when the lesson began, for the room its end will need. */
  const ahead = useRef<TodayView | null>(null);
  const cameBack = useRef(cameBackToLesson(entry));
  // Once, as on Practice.
  useEffect(() => rememberLessonEntry(undefined), []);

  useEffect(() => {
    let here = true;
    const read = async (): Promise<DayPhase | "cards" | null> => {
      // An answer of the lesson that was just left still counts.
      await answersSaved();
      const kept = liveLesson<Exercise, Answered>(DAY_KEY);
      // Back from a grammar page with only second goes left, which no list knows of.
      if (kept && cameBack.current && openOf(kept).length === 0)
        return {
          name: "session",
          exercises: kept.exercises,
          before: kept.before,
          resume: kept,
          day: began ?? undefined,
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
      // The list that Today showed is this lesson's. When it is not there, or old, the day is asked
      // once, before the lesson. A look after it could make the list again.
      const said = client.getQueryState<TodayView | null>(TODAY_KEY);
      ahead.current ??= (said?.isInvalidated ? null : said?.data) ?? null;
      ahead.current ??= await Promise.race([
        client.fetchQuery({ ...todayQuery(services, client), staleTime: 0, retry: false }),
        new Promise<null>((r) => setTimeout(() => r(null), DAY_WAIT)),
      ]).catch(() => null);
      const next = ahead.current?.next;
      if (next && "review" in next) return "cards";
      const day = await services.startToday(opts);
      if (!day?.exercises.length) {
        // Asked again, as the day may not have been there before.
        const now = await client
          .fetchQuery({ ...todayQuery(services, client), staleTime: 0, retry: false })
          .catch(() => null);
        if (now?.next && "review" in now.next) return "cards";
        // Its sentences are open still, and only the server has them.
        if (now?.next && !now.counting) throw new ServerUnreachableError();
        return null;
      }
      // Begun before a reload: what was looked up then is written down already.
      if (day.before.done > 0 && looked.lesson !== lookedIn(day)) {
        const keys = await services.lookedUpInLesson(day.lesson.refs).catch(() => []);
        looked = { lesson: lookedIn(day), keys: new Set(keys) };
      }
      // Left in this run of the app: with the second goes that were still to come.
      if (kept && sameLesson(kept, day)) {
        began = day;
        return {
          name: "session",
          exercises: kept.exercises,
          before: kept.before,
          resume: kept,
          day: began,
        };
      }
      began = day;
      return {
        name: "session",
        exercises: day.exercises,
        before: day.before,
        day: began,
        // Said at the start of a lesson that would have had listening.
        noVoice:
          noVoice &&
          day.before.done === 0 &&
          day.lesson.refs.some((r) => !r.startsWith("g:")) &&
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
        // The flashcards of the day come first.
        if (next === "cards")
          return void navigate({ to: "/review", search: { from: "today" }, replace: true });
        if (next?.name === "session") readAhead();
        startedAt.current = Date.now();
        if (next) setPhase(next);
        else if (byChoice)
          // The day is finished: what Today offers then, the words that are still due.
          void navigate({
            to: "/lesson",
            search: { due: "1", ...(from ? { from } : {}), next: "1" },
            replace: true,
          });
        else void navigate({ to: "/", replace: true });
      },
      (error: unknown) => {
        if (here) setPhase({ name: "failed", error });
      },
    );
    return () => {
      here = false;
    };
  }, [services, client, navigate, run, byChoice, from]);

  /** Makes the lesson, again or the next one. */
  const make = () => {
    setPhase({ name: "loading" });
    setRun((n) => n + 1);
  };
  /** The page of a day's lesson comes when its answers are saved, with the day as it is then. */
  const endDay = async (state: SessionState, day: TodayLesson) => {
    setPhase({ name: "ending" });
    await answersSaved();
    const read = () => services.today({ noVoice: noVoiceNow() }).catch(() => null);
    let shown = false;
    const show = (view: TodayView | null | undefined) => {
      const next = { name: "day-done", state, lesson: day, view, ahead: ahead.current } as const;
      if (!shown) setPhase(next);
      else setPhase((p) => (p.name === "day-done" && p.state === state ? next : p));
      shown = true;
    };
    const late = setTimeout(() => show(undefined), SOON);
    const view = await read();
    clearTimeout(late);
    show(view);
    // A repair of this lesson is written down, also when Today is not opened next (306).
    void services.weather().catch(() => {});
    if (!view?.counting) return;
    await services.todayCounted().catch(() => {});
    show(await read());
  };

  if (phase.name === "ending")
    return (
      <div className="page page--list practice" aria-busy>
        {/* A phone goes from the lesson's sheet to the end's with no page without one between. */}
        {computer ? null : <PhoneSheet className="ld-ending" />}
      </div>
    );
  if (phase.name === "loading") return waits(() => void leave());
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
          focusKey={DAY_KEY}
          onFinish={(answered, skipped, state) => {
            clearLesson();
            saved(answered);
            if (phase.day) {
              services.finishDayLesson?.(phase.day.lesson.index);
              if (answered.length > 0) lessonFinished(phase.day.lesson.index);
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
          />
        </div>
      )}
      {inspector.portal}
    </div>
  );
}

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
