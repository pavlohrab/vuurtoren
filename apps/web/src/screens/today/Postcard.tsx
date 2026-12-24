/** The postcard about last week. It turns over to a sentence that was read in that week. */
import { type DayMark, studyDayStart } from "@app/core";
import { ArrowRight, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button, formatNumber, motionAttr, useMotion } from "@app/ui";
import { useFeel } from "../../practice/feel.js";
import { addDays } from "../../services/todayDays.js";
import type { Postcard as Card } from "../../services/todayTypes.js";
import { Lighthouse } from "./Lighthouse.js";
import { SHAPES, middle } from "./WeekMarks.js";
import "./postcard.css";

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long" });
const STAMP = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function datesOf({ from, to }: Card): string {
  const [a, b] = [MONTH.format(from), MONTH.format(to)];
  const first = new Date(from).getDate();
  return `${first}${a === b ? "" : ` ${a}`} to ${new Date(to).getDate()} ${b}`;
}

/** When each sun rises after the one before, ms: the steps get shorter, so it reads as one wave. */
const WAVE = [100, 160, 210, 250, 280, 300, 315];

export function Postcard({
  card,
  marks = {},
  enters = false,
  onClose,
}: {
  card: Card;
  /** What each day of the week was, by its start. */
  marks?: Record<number, DayMark>;
  /** It comes in now, for the first time. */
  enters?: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const moves = useMotion(useFeel().movement);
  const [turned, setTurned] = useState(false);
  const [today] = useState(() => STAMP.format(studyDayStart(Date.now())));
  const front = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const { days, words, finished, sentence } = card;
  const numbers: [number, string][] = [
    [days, days === 1 ? "day that counts" : "days that count"],
    [words, words === 1 ? "word practiced" : "words practiced"],
  ];
  if (finished > 0)
    numbers.push([finished, finished === 1 ? "story finished" : "stories finished"]);
  // The button that turned the card is on the hidden side now, so the focus goes to the other one.
  const turn = () => {
    flushSync(() => setTurned(!turned));
    (turned ? front : back).current?.focus({ preventScroll: true });
  };
  const close = (
    <Button variant="ghost" icon className="pc-x" aria-label="Close the postcard" onClick={onClose}>
      <X size={18} aria-hidden />
    </Button>
  );
  return (
    <section
      className="pc"
      aria-labelledby={id}
      data-enters={enters ? "" : undefined}
      {...motionAttr(moves)}
    >
      <div className="pc-card" data-turned={turned ? "" : undefined}>
        <div className="pc-face pc-front" inert={turned}>
          {close}
          <h2 className="pc-title" id={id}>
            Your week in Dutch
          </h2>
          <p className="pc-meta">{datesOf(card)}</p>
          <svg className="pc-week" width="182" height="26" viewBox="0 0 140 20" aria-hidden="true">
            <path className="pc-ground" d="M0,18.5 H140" />
            {WAVE.map((delay, i) => {
              const day = addDays(card.to, i - 6);
              if (day < card.from) return null;
              const mark = marks[day] ?? "missed";
              return (
                <path
                  key={day}
                  className="pc-sun"
                  data-mark={mark}
                  d={SHAPES[mark === "free" ? "free" : "counted"](middle(i))}
                  style={{ animationDelay: `${delay}ms` }}
                />
              );
            })}
          </svg>
          <ul className="pc-numbers">
            {numbers.map(([n, says]) => (
              <li key={says}>
                <b>{formatNumber(n)}</b>
                {says}
              </li>
            ))}
          </ul>
          {sentence ? (
            <button type="button" className="k-link k-link--sm" ref={front} onClick={turn}>
              Turn the card <ArrowRight size={14} aria-hidden />
            </button>
          ) : null}
        </div>
        {sentence ? (
          <div className="pc-face pc-back" inert={!turned}>
            {close}
            <p className="pc-meta">A sentence you read this week</p>
            <p className="pc-sentence" lang="nl">
              {sentence.text}
            </p>
            <p className="pc-meta pc-from" lang="nl">
              {sentence.title}
            </p>
            <span className="pc-stamp" aria-hidden="true">
              <Lighthouse weather={null} lit={false} />
              <small>{today}</small>
            </span>
            <button type="button" className="k-link k-link--sm" ref={back} onClick={turn}>
              Turn it back <ArrowRight size={14} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
