/** The page after a day's lesson: what was done, and the next lesson or reading. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { grammarTopic } from "@app/content";
import { holdsLine } from "@app/core";
import { Count, PhoneSheet, RESULT_RESTS, RowLink, shortcutBlocked } from "@app/ui";
import { plural } from "../../format.js";
import { readLastText } from "../../lastText.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import type { TodayLesson, TodayView } from "../../services/types.js";
import { useBackClose } from "../../shell/backStack.js";
import { UpLink, useGoUp } from "../../shell/UpLink.js";
import { writeLocalJSON } from "../../storage/local.js";
import { pickContinue } from "../../textPages.js";
import { doneLine, tomorrowLine } from "../../todayText.js";
import { answersSaved } from "../answerSaves.js";
import { lessonCounts, rightFirst } from "../lessonCounts.js";
import type { SessionState } from "../practiceSession.js";
import { useFirstWeek } from "../today/useMoreToday.js";
import { useKeysThatFit } from "./keysThatFit.js";
import { LEVEL_ROW } from "../settings/places.js";
import { Arriving } from "./Session.js";
import "./lessonDone.css";
import { OPENED } from "../../shell/pages.js";

// 0.4 counted the lessons of a day on the device. The day's plan says it now.
writeLocalJSON("vuurtoren.practice.today", null);

/** After this the page stops waiting for the day and the next story (ms). */
const GIVES_UP = 2000;

interface DaySummaryProps {
  state: SessionState;
  lesson: TodayLesson;
  /** The day after the lesson; undefined while it is read, null when it could not be. */
  view: TodayView | null | undefined;
  /** The day as read while the lesson ran: only the room its lines need. */
  ahead: TodayView | null;
  /** The day had counted before this lesson. */
  counted: boolean;
  /** The day began to count in this lesson. */
  countedNow: boolean;
  onNext: () => void;
}

export function DaySummary({
  state,
  lesson,
  view,
  ahead,
  counted,
  countedNow,
  onNext,
}: DaySummaryProps) {
  const services = useServices();
  const feel = useFeel();
  const goUp = useGoUp();
  const words = lessonCounts(state).answered;
  const right = rightFirst(state);

  const firstWeek = useFirstWeek();
  // The same query, for whether it is still out.
  const week = useQuery({ queryKey: ["firstWeek"], queryFn: () => services.firstWeek() });
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  // While something is still being counted, nothing is said about the rest of the day.
  const read = view && !view.counting ? view : null;
  const tomorrow = useQuery({
    queryKey: ["tomorrowDue", "end"],
    queryFn: () => answersSaved().then(() => services.tomorrowDue()),
    enabled: !!read?.progress.finished && firstWeek,
    gcTime: 0,
  });
  const readIsLast = !!read?.progress.finished;
  // The study day turned while the lesson ran: what was read is another day's list.
  const turned = !!view && lesson.day !== undefined && view.plan.day !== lesson.day;
  const waits =
    !turned &&
    (view === undefined ||
      !!view?.counting ||
      (readIsLast && (texts.isPending || week.isPending || (firstWeek && tomorrow.isPending))));

  // What the page says about the rest of the day is settled once, when it is all there or after
  // two seconds. After that no button changes or comes in.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGaveUp(true), GIVES_UP);
    return () => clearTimeout(t);
  }, []);
  const [settled, setSettled] = useState<{
    day: TodayView | null;
    reading: ReturnType<typeof pickContinue>;
    tomorrow: string | null;
  } | null>(null);
  if (!settled && (gaveUp || !waits)) {
    // A late side question does not take away what the day says.
    const day = turned ? null : read;
    const ends = !!day?.progress.finished;
    setSettled({
      day,
      reading: ends && texts.data ? pickContinue(texts.data, readLastText()) : null,
      tomorrow: ends && firstWeek && tomorrow.data ? tomorrowLine(tomorrow.data) : null,
    });
  }
  const day = settled?.day ?? null;
  const reading = settled?.reading ?? null;
  const tomorrowSays = settled?.tomorrow;
  const next = day?.next && "index" in day.next ? day.next : null;
  const last = !!day?.progress.finished;
  const { index } = lesson.lesson;
  const of = Math.max(index, day ? day.progress.lessons : lesson.lesson.of);
  const holds = next ? day!.holds[next.index - 1] : null;
  // A page that came before the day keeps the places it came with.
  const [waited] = useState(waits);

  // The room for lines that are not there yet, from the day as it was during the lesson.
  const expectsLast = index >= (ahead?.progress.lessons ?? lesson.lesson.of);
  const expected = ahead?.holds[index];
  const room = !waited
    ? null
    : expectsLast
      ? `Done for today, ${ahead ? doneLine(ahead) : `${of} lessons, 20 minutes`}`
      : `Next is lesson ${index + 1}, with ${
          expected ? holdsLine(expected) : "10 cards that are due"
        }.`;
  const line = next
    ? `Next is lesson ${next.index}${holds ? `, with ${holdsLine(holds)}` : ""}.`
    : last
      ? `Done for today, ${doneLine(day!)}`
      : null;

  const ai = useQuery({
    queryKey: ["ai-status"],
    queryFn: () => services.aiStatus(),
    enabled: last,
  });
  const missed = state.answered.filter((a) => !a.result.correct).map((a) => a.exercise.key);
  const talk = [...new Set([...missed, ...state.answered.map((a) => a.exercise.key)])].slice(0, 6);
  // A grammar point missed twice or more in this lesson: its page.
  const misses = new Map<string, number>();
  for (const a of state.answered)
    if (!a.result.correct && a.exercise.topic && !a.exercise.fromTopic)
      misses.set(a.exercise.topic, (misses.get(a.exercise.topic) ?? 0) + 1);
  const [weakId, weakMisses = 0] = [...misses].sort((a, b) => b[1] - a[1])[0] ?? [];
  const weak = weakId && weakMisses >= 2 ? grammarTopic(weakId) : undefined;

  // A grammar lesson has no words to show in Words.
  const hadWords = lesson.lesson.step !== "grammar";
  const talks = last && !!ai.data?.configured && talk.length > 0;

  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.querySelector("main.content")?.scrollTo?.({ top: 0 });
    headRef.current?.focus({ preventScroll: true });
    if (words > 0) playSound("done", feel);
    // Once, when the page comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useBackClose(true, () => goUp("/"));
  const actions = useRef<HTMLDivElement>(null);
  useKeysThatFit(actions);
  const [cameAt] = useState(() => performance.now());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      if (e.repeat || shortcutBlocked(e)) return;
      if (e.key === "Enter" && performance.now() < cameAt + RESULT_RESTS) e.preventDefault();
      else if (e.key === "Escape") {
        e.preventDefault();
        goUp("/");
      } else if (!(e.target instanceof Element && e.target.closest("button,a,input"))) {
        e.preventDefault();
        actions.current?.querySelector<HTMLElement>(".k-btn--primary")?.click();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [goUp, cameAt]);

  const button = (filled: boolean) => `k-btn k-btn--${filled ? "primary" : "secondary"} k-btn--lg`;
  const enter = feel.keysForAnswers ? (
    <kbd className="ex-key" aria-hidden>
      Enter
    </kbd>
  ) : null;
  const number = (value: number, delay: number, label: string) => (
    <div>
      <b>
        <Count value={value} from={0} delay={delay} animated={moving(feel)} />
      </b>
      <span>{label}</span>
    </div>
  );

  return (
    <Arriving meet={false} className="ld ld--sheet" data-look="0.5">
      <PhoneSheet>
        <div className="ld-top">
          <h1 className="page-title" tabIndex={-1} ref={headRef}>
            Lesson {index} of {of} is done
          </h1>
          {countedNow && next ? (
            <p className="ld-count">Today counts, even if you stop here.</p>
          ) : waited && !counted && !expectsLast ? (
            <p className="ld-count ld-room" aria-hidden>
              Today counts, even if you stop here.
            </p>
          ) : null}
          <div className="ld-nums">
            {number(
              words,
              0,
              lesson.lesson.step === "grammar" ? "exercises done" : "words practiced",
            )}
            {number(right, 80, "right the first time")}
          </div>
          {line ? (
            <p>{line}</p>
          ) : room ? (
            <p className="ld-room" aria-hidden>
              {room}
            </p>
          ) : null}
          {state.unchecked > 0 && right === words ? (
            <p>
              You made no mistakes, but the AI could not check {plural(state.unchecked, "sentence")}
              .
            </p>
          ) : null}
          {tomorrowSays ? (
            <p className="ld-small">{tomorrowSays}</p>
          ) : waited && expectsLast && firstWeek ? (
            <p className="ld-small ld-room" aria-hidden>
              Tomorrow: 8 words come back.
            </p>
          ) : null}
          {state.skipped > 0 ? (
            <p className="ld-small">
              {state.skipped} listening {state.skipped === 1 ? "exercise was" : "exercises were"}{" "}
              skipped, because this device has no Dutch voice.
            </p>
          ) : null}
        </div>
        <div className="ld-acts" ref={actions}>
          {/* One element in every state, so that it stays where it is. */}
          <UpLink to="/" className={button(!!settled && !next && !reading)}>
            {next ? "Stop here" : "Back to Today"} {settled && !next && !reading ? enter : null}
          </UpLink>
          {next ? (
            <Link
              to="/lesson"
              search={{}}
              replace
              className={button(true)}
              onClick={(e) => {
                e.preventDefault();
                onNext();
              }}
            >
              Next lesson {enter}
            </Link>
          ) : reading ? (
            <Link
              to="/read/$textId"
              params={{ textId: reading.text.id }}
              replace
              className={button(true)}
            >
              {reading.started ? "Continue reading" : "Start reading"} {enter}
            </Link>
          ) : waited ? (
            <span className="ld-place" aria-hidden />
          ) : null}
        </div>
      </PhoneSheet>
      {hadWords || weak || talks || firstWeek ? (
        <div className="ld-under">
          <ul className="k-list">
            {weak ? (
              <li>
                <RowLink
                  label="Read about it"
                  line={`${weak.title}: ${weakMisses} missed`}
                  link={<Link to="/grammar/$topic" params={{ topic: weak.id }} />}
                />
              </li>
            ) : null}
            {hadWords ? (
              <li>
                <RowLink
                  label="See these words in Words"
                  link={
                    <Link
                      to="/words"
                      search={missed.length ? { source: "practice-again" } : { state: "learning" }}
                      state={OPENED}
                      replace
                    />
                  }
                />
              </li>
            ) : null}
            {talks ? (
              <li>
                <RowLink
                  label="Talk about these words"
                  link={<Link to="/talk" search={{ words: talk.join(",") }} replace />}
                />
              </li>
            ) : null}
            {firstWeek ? (
              <li>
                <RowLink
                  label="Change my level"
                  link={
                    <Link to="/settings" search={{ section: "words" }} hash={LEVEL_ROW} replace />
                  }
                />
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </Arriving>
  );
}
