/** The page after a day's lesson: what was done, and the next lesson or reading. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { grammarTopic } from "@app/content";
import { holdsLine } from "@app/core";
import { Count, RowLink, shortcutBlocked } from "@app/ui";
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
import { Arriving } from "./Session.js";
import "./lessonDone.css";

// 0.4 counted the lessons of a day on the device. The day's plan says it now.
writeLocalJSON("vuurtoren.practice.today", null);

/** From here on a press or a key counts, after the lesson's last Continue (ms). */
const RESTS = 300;

interface DaySummaryProps {
  state: SessionState;
  lesson: TodayLesson;
  /** The day after the lesson; null when it could not be read. */
  view: TodayView | null;
  /** The day began to count in this lesson. */
  countedNow: boolean;
  onNext: () => void;
}

export function DaySummary({ state, lesson, view, countedNow, onNext }: DaySummaryProps) {
  const services = useServices();
  const feel = useFeel();
  const goUp = useGoUp();
  const words = lessonCounts(state).answered;
  const right = rightFirst(state);

  // While something is still being counted, nothing is said about the rest of the day.
  const day = view && !view.counting ? view : null;
  const next = day?.next && "index" in day.next ? day.next : null;
  const last = !!day?.progress.finished;
  const { index } = lesson.lesson;
  const of = Math.max(index, day ? day.progress.lessons : lesson.lesson.of);
  const holds = next ? day!.holds[next.index - 1] : null;

  const firstWeek = useFirstWeek();
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const reading = last && texts.data ? pickContinue(texts.data, readLastText()) : null;
  const ai = useQuery({
    queryKey: ["ai-status"],
    queryFn: () => services.aiStatus(),
    enabled: last,
  });
  const tomorrow = useQuery({
    queryKey: ["tomorrowDue", "end"],
    queryFn: () => answersSaved().then(() => services.tomorrowDue()),
    enabled: last && firstWeek,
    gcTime: 0,
  });
  const tomorrowSays = last && firstWeek && tomorrow.data && tomorrowLine(tomorrow.data, true);

  const missed = state.answered.filter((a) => !a.result.correct).map((a) => a.exercise.key);
  const talk = [...new Set([...missed, ...state.answered.map((a) => a.exercise.key)])].slice(0, 6);
  // A grammar point missed twice or more in this lesson: its page.
  const misses = new Map<string, number>();
  for (const a of state.answered)
    if (!a.result.correct && a.exercise.topic && !a.exercise.fromTopic)
      misses.set(a.exercise.topic, (misses.get(a.exercise.topic) ?? 0) + 1);
  const [weakId, weakMisses = 0] = [...misses].sort((a, b) => b[1] - a[1])[0] ?? [];
  const weak = weakId && weakMisses >= 2 ? grammarTopic(weakId) : undefined;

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
  const [cameAt] = useState(() => performance.now());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      if (e.repeat || shortcutBlocked(e)) return;
      if (e.key === "Enter" && performance.now() < cameAt + RESTS) e.preventDefault();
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
    <Arriving meet={false} className="ld" data-look="0.5">
      <h1 className="page-title" tabIndex={-1} ref={headRef}>
        Lesson {index} of {of} is done
      </h1>
      {countedNow && next ? <p className="ld-count">Today counts, even if you stop here.</p> : null}
      <div className="ld-nums">
        {number(words, 0, lesson.lesson.step === "grammar" ? "exercises done" : "words practiced")}
        {number(right, 80, "right the first time")}
      </div>
      {next ? (
        <p>
          Next is lesson {next.index}
          {holds ? `, with ${holdsLine({ ...holds, from: null })}` : ""}.
        </p>
      ) : last ? (
        <p>Done for today, {doneLine(day!)}</p>
      ) : null}
      {state.unchecked > 0 && right === words ? (
        <p>
          You made no mistakes, but the AI could not check {plural(state.unchecked, "sentence")}.
        </p>
      ) : null}
      {tomorrowSays ? <p className="ld-small">{tomorrowSays}</p> : null}
      {state.skipped > 0 ? (
        <p className="ld-small">
          {state.skipped} listening {state.skipped === 1 ? "exercise was" : "exercises were"}{" "}
          skipped: no Dutch voice is available in this browser.
        </p>
      ) : null}
      <div className="ld-acts" ref={actions}>
        {next ? (
          <>
            <UpLink to="/" className={button(false)}>
              Stop here
            </UpLink>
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
          </>
        ) : (
          <>
            <UpLink to="/" className={button(!reading)}>
              Back to Today {reading ? null : enter}
            </UpLink>
            {reading ? (
              <Link
                to="/read/$textId"
                params={{ textId: reading.text.id }}
                replace
                className={button(true)}
              >
                {reading.started ? "Continue reading" : "Start reading"} {enter}
              </Link>
            ) : null}
          </>
        )}
      </div>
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
        <li>
          <RowLink
            label="See these words in Words"
            link={
              <Link
                to="/words/all"
                search={missed.length ? { source: "practice-again" } : { state: "learning" }}
                replace
              />
            }
          />
        </li>
        {last && ai.data?.configured && talk.length ? (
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
              link={<Link to="/settings" search={{ section: "words" }} replace />}
            />
          </li>
        ) : null}
      </ul>
    </Arriving>
  );
}
