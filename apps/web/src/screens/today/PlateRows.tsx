/**
 * The rows of the card, the same on every kind of day: the beam, the title, the line, the button
 * and the day's count. They never change place, so nothing moves under the thumb after a lesson.
 */
import { ChevronDown } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { ComputerFrameContext, Plate, Skeleton } from "@app/ui";
import type { TodayView } from "../../services/types.js";
import { LIT_AGAIN, countLine } from "../../todayText.js";
import { moving, useFeel } from "../../practice/feel.js";
import { forgetFinished } from "../lessonToday.js";
import { Beam } from "./Beam.js";
import {
  type Words,
  landOf,
  lessonsDone,
  playBeam,
  playOf,
  quietWayOn,
  rollCount,
  wordsOf,
  writeShown,
} from "./beamPlay.js";
import { DayList } from "./DayList.js";
import { useWeather } from "./useWeather.js";
import { coneLevel, flickerOf } from "./weathering.js";

/** A line of the card whose words are not known yet: a bar in its place. */
export function Bar({ width }: { width: string }) {
  return (
    <span className="td-bar">
      <Skeleton style={{ width, height: "0.72em" }} />
    </span>
  );
}

/** The day's count with its number in bold. It opens the day's list. */
function CountRow({ view }: { view: TodayView }) {
  const line = countLine(view);
  const id = useId();
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  // On a computer the list lies over the page.
  const over = useContext(ComputerFrameContext) && open;
  useEffect(() => {
    if (!over) return;
    const seen = new AbortController();
    const { signal } = seen;
    const inside = (at: EventTarget | null) =>
      at instanceof Node &&
      (row.current?.contains(at) || document.getElementById(id)?.contains(at));
    const away = (e: Event) => {
      // A click on the list's text puts the focus on the box around the page.
      const around = e.type === "focusin" && (e.target as Node).contains(row.current);
      if (!around && !inside(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, { signal });
    document.addEventListener("focusin", away, { signal });
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape") return;
        row.current?.focus();
        setOpen(false);
      },
      { signal },
    );
    return () => seen.abort();
  }, [over, id]);
  if (line === null)
    return (
      <div className="td-count">
        <Bar width="170px" />
      </div>
    );
  const [, number, of, words] = /^(\d+)( of \d+)?(.*)$/.exec(line)!;
  return (
    <>
      <button
        ref={row}
        type="button"
        className="td-count"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span>
          <b>
            <span>{number}</span>
            {of}
          </b>
          {words}
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      <DayList view={view} id={id} open={open} />
    </>
  );
}

/** The card as it stood last, for the words that change after a lesson. */
let stood: Words | null = null;
/** An answer that is still being saved can bring the lesson this long after the card, ms. */
const LATE_MS = 2000;

/** Shows once on the card what the lesson that just ended did, and draws the weather for it. */
function useBeamPlay(view: TodayView | null) {
  const card = useRef<HTMLElement>(null);
  /** The card has shown its count on this visit: a change of it now is a sync's. */
  const counted = useRef(false);
  const moves = moving(useFeel());
  const weather = useWeather(view !== null, (now) => {
    const play = playOf(view);
    return play && landOf(play, flickerOf(now), moves);
  });
  useLayoutEffect(() => {
    const done = view && lessonsDone(view);
    if (!view || done === null || !card.current) return;
    const old = stood;
    stood = wordsOf(card.current, view);
    const play = playOf(view);
    writeShown({ day: view.plan.day, done });
    if (!play) {
      if (counted.current && old && moves) rollCount(card.current, old, view);
      counted.current = true;
      return;
    }
    counted.current = true;
    forgetFinished();
    const { now, before, letGo } = weather;
    playBeam(card.current, play, {
      moves,
      flicker: flickerOf(now),
      light: coneLevel(before ?? now),
      lamp: !!now?.lit && !!before && !before.lit,
      old,
      view,
      onEnd: () => flushSync(letGo),
    });
  });
  useLayoutEffect(() => {
    const plate = card.current;
    return () => {
      // A skeleton that goes has no link under it: what stood on the card before is kept.
      if (stood && plate) stood = { ...stood, read: quietWayOn(plate) ?? stood.read };
    };
  }, []);
  const stands = view !== null;
  useEffect(() => {
    if (!stands) return;
    const timer = setTimeout(forgetFinished, LATE_MS);
    return () => clearTimeout(timer);
  }, [stands]);
  return { card, ...weather };
}

export function PlateRows({
  view,
  title,
  line,
  oneLine = false,
  note,
  action,
  under,
  beam,
  busy = false,
}: {
  /** Null while the day is read. */
  view: TodayView | null;
  title: string | null;
  line: ReactNode;
  /** The line is one line at most, and the button moves up to it. */
  oneLine?: boolean;
  /** A line of its own above the button, under a thin rule. */
  note?: string | null;
  action: ReactNode;
  /** What stands under the button. */
  under?: ReactNode;
  beam: { lessons: number; done: number; lit: boolean };
  busy?: boolean;
}) {
  const id = useId();
  const { card, weather, now } = useBeamPlay(view);
  const lit = !!now?.lit;
  // Nothing moves on a card that stands. A line that comes later than the card takes the place of
  // the one that is there, or waits for the next visit.
  const [inTime] = useState(lit);
  const says = lit && (note || inTime) ? LIT_AGAIN : note;
  // On a computer it stands beside the button, so that the sheet keeps its height.
  const beside = useContext(ComputerFrameContext) && action !== null;
  const noted = says ? (
    <p className="td-note">
      <span>{says}</span>
      {lit && note && !inTime ? (
        <span className="td-note-room" aria-hidden="true">
          {note}
        </span>
      ) : null}
    </p>
  ) : null;
  return (
    <section
      ref={card}
      className="td-plate"
      aria-busy={busy || undefined}
      {...(title ? { "aria-labelledby": id } : {})}
    >
      <Plate as="div">
        <Beam
          {...beam}
          lit={beam.lit || !!weather?.lit}
          holds={view?.holds ?? []}
          steps={view?.lessonSteps ?? []}
          weather={weather}
        />
        {title ? (
          <h2 className="td-title" id={id}>
            {title}
          </h2>
        ) : (
          <div className="td-title">
            <Bar width="62%" />
          </div>
        )}
        <div className={oneLine ? "td-line td-line--one" : "td-line"}>{line}</div>
        {beside ? null : noted}
        {action ? (
          <div className="td-act">
            {beside ? noted : null}
            {action}
          </div>
        ) : null}
        {under}
        {view ? (
          <CountRow view={view} />
        ) : (
          <div className="td-count">
            <Bar width="170px" />
          </div>
        )}
      </Plate>
    </section>
  );
}
