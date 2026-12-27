/** After the last flashcard that Today opened: the lesson that comes next, or the end of the day. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type MouseEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import {
  ComputerFrameContext,
  PhoneSheet,
  RESULT_RESTS,
  RowLink,
  shortcutBlocked,
  useArmed,
} from "@app/ui";
import { plural } from "../../format.js";
import { readLastText } from "../../lastText.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import type { DayWord } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { UpLink } from "../../shell/UpLink.js";
import { LEVEL_ROW } from "../settings/places.js";
import { pickContinue } from "../../textPages.js";
import { openPart, tomorrowLine } from "../../todayText.js";
import { Numbers, NextPart, dayNumbers, enterKey, wayOn } from "../lesson/NextPart.js";
import { lessonFinished } from "../lessonToday.js";
import { Beam } from "../today/Beam.js";
import { useFirstWeek } from "../today/useMoreToday.js";
import "../lesson/lessonDone.css";

/** A button takes no press that was meant for the last card (ms); useArmed adds its own 100. */
const ARRIVES = 200;

/** The place of the flashcards that were done last, from 1. 0 when none are. */
const lastCards = ({ parts }: TodayView) =>
  parts.findLastIndex((p) => p.kind === "cards" && p.done >= p.total) + 1;

/** Whether this day's flashcards have an end: they were done, now or before a reload. */
export const cardsDone = (day: TodayView | null | undefined): day is TodayView =>
  !!day && lastCards(day) > 0;

export function CardsEnd({
  day,
  firstWords,
  did,
  waiting,
  away,
  notice,
  onMoreCards,
}: {
  /** The day after the last answer. Null when it could not be read. */
  day: TodayView | null;
  /** The words of the learner's first day; empty on every other day. */
  firstWords: readonly DayWord[];
  /** Something was answered, or marked as known, in this visit. */
  did: boolean;
  /** Missed cards that come back later. */
  waiting: number;
  /** Said when words of the list wait for the server. No other flashcard is left then. */
  away: ReactNode;
  notice: ReactNode;
  /** More flashcards are next: Review reads them. */
  onMoreCards: () => void;
}) {
  const services = useServices();
  const feel = useFeel();
  const computer = useContext(ComputerFrameContext);
  const end = useRef<HTMLElement>(null);
  const next = day && openPart(day) >= 0 && !(away && wayOn(day).to === "/review") ? day : null;
  const last = !!day?.progress.finished;
  const first = last ? firstWords : [];
  const at = day ? lastCards(day) : 0;
  // While words wait, the day can still count them in the part that was just played.
  const done = away
    ? day?.parts.findLast((p) => p.kind === "cards" && p.done > 0)
    : day?.parts[at - 1];

  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: last,
  });
  const reading = last && texts.data ? pickContinue(texts.data, readLastText()) : null;
  const firstWeek = useFirstWeek(last);
  const tomorrow = useQuery({
    queryKey: ["tomorrowDue", "end"],
    queryFn: () => services.tomorrowDue(),
    enabled: last && firstWeek,
    gcTime: 0,
  });
  const tomorrowSays = tomorrow.data ? tomorrowLine(tomorrow.data) : null;

  useEffect(() => {
    if (!did) return;
    if (waiting === 0) playSound("done");
    if (at > 0) lessonFinished(at);
    // Once, when the end comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A repair of these flashcards is written down, also when Today is not opened next (306).
  useEffect(() => {
    void services.weather().catch(() => {});
  }, [services]);
  // As at the end of a lesson: the title has the focus, and Enter does the filled button.
  const [cameAt] = useState(() => performance.now());
  const armed = useArmed(cameAt + ARRIVES);
  useEffect(() => {
    end.current?.querySelector("h1")?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || shortcutBlocked(e)) return;
      if (e.target instanceof Element && e.target.closest("button,a,input")) return;
      e.preventDefault();
      if (performance.now() < cameAt + RESULT_RESTS) return;
      end.current?.querySelector<HTMLElement>(".k-btn--primary")?.click();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [cameAt]);

  const onNext = (e: MouseEvent) => {
    if (!next || wayOn(next).to !== "/review") return;
    e.preventDefault();
    onMoreCards();
  };
  const enter = enterKey(computer && feel.keysForAnswers);
  const button = (filled: boolean) => `k-btn k-btn--${filled ? "primary" : "secondary"} k-btn--lg`;
  const reads = last && (!!reading || texts.isPending);
  const title = last
    ? first.length === 0
      ? "Done for today"
      : first.length === 1
        ? "Your first word"
        : `Your first ${first.length} words`
    : done && (away || done.round !== undefined)
      ? `${plural(done.done, "flashcard")} ${done.done === 1 ? "is" : "are"} done`
      : "Your flashcards are done";

  return (
    <section
      className="ld ld--sheet ld--framed cs-end"
      data-look="0.5"
      aria-labelledby="review-end-title"
      ref={end}
      onPointerDownCapture={armed.onPointerDownCapture}
      onClickCapture={(e) => {
        if (armed.take()) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <PhoneSheet>
        <div className="ld-top">
          {day ? <Beam parts={day.parts} /> : null}
          <h1 id="review-end-title" className="page-title" tabIndex={-1}>
            {title}
          </h1>
          {waiting > 0 ? (
            <p className="ld-count">
              {plural(waiting, "card")} you missed {waiting === 1 ? "comes" : "come"} back with your
              next flashcards.
            </p>
          ) : null}
          {first.length > 0 ? (
            <>
              <ul className="ld-first">
                {first.map(({ key, word, gloss }) => (
                  <li key={key}>
                    <b lang="nl">{word}</b> <span>{gloss}</span>
                  </li>
                ))}
              </ul>
              <p>Done for today, {plural(Math.max(1, day!.spentMinutes), "minute")}</p>
            </>
          ) : last ? (
            <Numbers of={dayNumbers(day!)} animated={moving(feel)} />
          ) : null}
          {last && tomorrowSays ? (
            <p className="ld-small">{tomorrowSays}</p>
          ) : last && firstWeek && tomorrow.isPending ? (
            // Its room, so that the buttons stay where they are.
            <p className="ld-small ld-room" aria-hidden>
              Tomorrow: 10 words come back.
            </p>
          ) : null}
          {next ? <NextPart day={next} onClick={onNext} /> : null}
          {away}
          {notice}
        </div>
        <div className="ld-acts">
          <UpLink to="/" className={button(!next && !reads)}>
            {next ? "Stop here" : "Back to Today"} {!next && !reads ? enter : null}
          </UpLink>
          {next ? (
            <Link {...wayOn(next)} className={button(true)} onClick={onNext}>
              Continue {enter}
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
          ) : reads ? (
            <span className="ld-place" aria-hidden />
          ) : null}
        </div>
      </PhoneSheet>
      {/* As at the end of a lesson (191): the first day is flashcards only. */}
      {last && firstWeek ? (
        <div className="ld-under">
          <ul className="k-list">
            <li>
              <RowLink
                label="Change my level"
                link={
                  <Link to="/settings" search={{ section: "words" }} hash={LEVEL_ROW} replace />
                }
              />
            </li>
          </ul>
        </div>
      ) : null}
    </section>
  );
}
