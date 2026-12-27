/** What the end of a part of the day shows: the part that comes next, or the numbers of the day. */
import { Link } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { Count, Slip } from "@app/ui";
import type { TodayView } from "../../services/types.js";
import { PART_NAMES, nextHolds, nextLine, openPart } from "../../todayText.js";

/** Where Continue leads: the flashcards while one is open, and else the lesson. */
export const wayOn = (day: TodayView) =>
  ({
    to: day.parts[openPart(day)]?.kind === "cards" ? "/review" : "/lesson",
    search: { from: "today" },
    replace: true,
  }) as const;

const lower = (line: string) => line.charAt(0).toLowerCase() + line.slice(1);

/** The next part as a framed row: what it holds and how long it takes. */
export function NextPart({ day, onClick }: { day: TodayView; onClick?: (e: MouseEvent) => void }) {
  const part = day.parts[openPart(day)];
  if (!part) return null;
  const holds = nextHolds(day);
  const time = nextLine(day);
  const line = [holds, time && lower(time)].filter(Boolean).join(", ");
  return (
    <div className="ld-next">
      <Slip
        title={PART_NAMES[part.kind]}
        // The line of a round has the numbers of its flashcards and its exercises.
        {...(part.round === undefined ? { big: String(part.total - part.done) } : {})}
        {...(line ? { line } : {})}
        link={<Link {...wayOn(day)} onClick={onClick} />}
      />
    </div>
  );
}

/** The numbers of an end, in columns. */
export function Numbers({
  of,
  animated,
}: {
  of: readonly (readonly [value: number, label: string])[];
  animated: boolean;
}) {
  return (
    <div className="ld-nums" data-of={of.length}>
      {of.map(([value, label], i) => (
        <div key={label}>
          <b>
            <Count value={value} from={0} delay={i * 80} animated={animated} />
          </b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

/** What was done today. A day without a lesson, or without flashcards, says no number of it. */
export function dayNumbers({ parts, spentMinutes }: TodayView): [number, string][] {
  const sum = (kind: "cards" | "lesson") =>
    parts.reduce((n, p) => n + (p.kind === kind ? p.total : 0), 0);
  const minutes = Math.max(1, spentMinutes);
  const all: [number, string, string][] = [
    [sum("cards"), "flashcard", "flashcards"],
    [sum("lesson"), "exercise", "exercises"],
    [minutes, "minute", "minutes"],
  ];
  return all.flatMap(([n, one, many]) => (n > 0 ? [[n, n === 1 ? one : many]] : []));
}

/** The number of the lesson at place `index` of the day (from 1), and how many lessons there are. */
export function lessonNumber(parts: TodayView["parts"], index: number): { n: number; of: number } {
  const lessons = (to: number) => parts.slice(0, to).filter((p) => p.kind === "lesson").length;
  return { n: Math.max(1, lessons(index)), of: Math.max(1, lessons(parts.length)) };
}

/** "Enter" on the filled button, for someone who answers with the keys. */
export const enterKey = (on: boolean): ReactNode =>
  on ? (
    <kbd className="ex-key" aria-hidden>
      Enter
    </kbd>
  ) : null;
