/** The page after a day's lesson: what was done, and the next part of the day or reading. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { grammarTopic } from "@app/content";
import { partLine } from "@app/core";
import { PhoneSheet, RESULT_RESTS, RowLink, shortcutBlocked } from "@app/ui";
import { readLastText } from "../../lastText.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import type { TodayLesson, TodayView } from "../../services/types.js";
import { useBackClose } from "../../shell/backStack.js";
import { UpLink, useGoUp } from "../../shell/UpLink.js";
import { writeLocalJSON } from "../../storage/local.js";
import { pickContinue } from "../../textPages.js";
import { openPart, tomorrowLine } from "../../todayText.js";
import { answersSaved } from "../answerSaves.js";
import { lessonCounts, rightFirst, uncheckedLine } from "../lessonCounts.js";
import type { SessionState } from "../practiceSession.js";
import { Beam } from "../today/Beam.js";
import { useFirstWeek } from "../today/useMoreToday.js";
import { useKeysThatFit } from "./keysThatFit.js";
import { NextPart, Numbers, dayNumbers, enterKey, lessonNumber, wayOn } from "./NextPart.js";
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
  onNext: () => void;
}

/** The day of before the lesson, as it is once part `index` (from 1) is done. */
function afterPart(day: TodayView, index: number): TodayView {
  const parts = day.parts.map((p, i) =>
    i === index - 1 ? { ...p, done: p.total, secondsLeft: 0 } : p,
  );
  const at = parts.findIndex((p) => p.done < p.total);
  const open = parts[at];
  const left = open ? open.total - open.done : 0;
  return {
    ...day,
    parts,
    next: !open
      ? null
      : open.kind === "cards"
        ? { review: left }
        : { index: at + 1, of: parts.length, left, done: open.done },
  };
}

export function DaySummary({ state, lesson, view, ahead, onNext }: DaySummaryProps) {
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
  const next = day && openPart(day) >= 0 ? day : null;
  const last = !!day?.progress.finished;
  const { index } = lesson.lesson;
  // A page that came before the day keeps the places it came with.
  const [waited] = useState(waits);
  // Until the day is there: as it was when the lesson began, with this lesson done.
  const expected = ahead && afterPart(ahead, index);
  const expectsLast = expected ? !expected.next : index >= lesson.lesson.of;
  const ends = settled ? last : expectsLast && !!expected;
  const parts = day?.parts ?? expected?.parts ?? [];
  const { n, of } = lessonNumber(parts, index);

  const nextLesson = (of: TodayView) => {
    const at = openPart(of);
    const part = of.parts[at];
    return part?.kind === "lesson"
      ? `Next is lesson ${lessonNumber(of.parts, at + 1).n}, with ${partLine(part.holds)}.`
      : null;
  };
  /** What comes next: a line about the lesson, or the flashcards as a row. */
  const nextPart = (of: TodayView) => {
    const line = nextLesson(of);
    return line ? <p>{line}</p> : <NextPart day={of} />;
  };
  const cardsNext = !!next && wayOn(next).to === "/review";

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

  // Grammar has no words to show in Words.
  const hadWords = state.answered.some(
    (a) => !a.exercise.planRefs?.some((r) => r.startsWith("g:")),
  );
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
  const enter = enterKey(feel.keysForAnswers);
  const ofLesson = [
    [words, words === 1 ? "exercise done" : "exercises done"],
    [right, "right the first time"],
  ] as const;

  return (
    <Arriving meet={false} className="ld ld--sheet" data-look="0.5">
      <PhoneSheet>
        <div className="ld-top">
          {parts.length > 0 ? <Beam parts={parts} /> : null}
          <h1 className="page-title" tabIndex={-1} ref={headRef}>
            {ends
              ? "Done for today"
              : of > 1
                ? `Lesson ${n} of ${of} is done`
                : "Your lesson is done"}
          </h1>
          {!ends ? (
            <Numbers of={ofLesson} animated={moving(feel)} />
          ) : day ? (
            <Numbers of={dayNumbers(day)} animated={moving(feel)} />
          ) : (
            // The minutes are not known yet: the room of the numbers.
            <div className="ld-room" aria-hidden>
              <Numbers of={dayNumbers(expected!)} animated={false} />
            </div>
          )}
          {ends && words > 0 ? (
            <p className="ld-small">
              You got {right} of {words} right the first time{of > 1 ? " in this lesson" : ""}.
            </p>
          ) : null}
          {next ? (
            nextPart(next)
          ) : waited && !expectsLast && expected ? (
            <div className="ld-room" aria-hidden>
              {nextPart(expected)}
            </div>
          ) : null}
          {state.unchecked > 0 && right === words ? (
            <p>{uncheckedLine(state.unchecked, words > 0)}</p>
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
          {next && cardsNext ? (
            <Link {...wayOn(next)} className={button(true)}>
              Continue {enter}
            </Link>
          ) : next ? (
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
