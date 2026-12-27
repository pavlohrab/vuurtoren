/** The lines about the day: how much there is, its lessons and the next one. */
import { holdsLine, isItemRef, parseRef, partLine } from "@app/core";
import { plural } from "./format.js";
import type { TodayView } from "./services/types.js";

/** Null while the number is not known. */
export function countLine({ counting, progress: { done, total } }: TodayView): string | null {
  if (counting) return null;
  return done === 0 ? `${total} to practice today` : `${done} of ${total} done`;
}

type Part = TodayView["parts"][number];
/** A part of the day as the beam and the opened list show it: a run, or all of one round. */
export interface Piece {
  parts: readonly Part[];
  total: number;
  done: number;
  seconds: number;
  secondsLeft: number;
}

const sum = (of: readonly Part[], what: "total" | "done" | "seconds" | "secondsLeft") =>
  of.reduce((n, p) => n + p[what], 0);

/** The parts of the day, with those of one round together. */
export function piecesOf(parts: readonly Part[]): Piece[] {
  const together: Part[][] = [];
  for (const p of parts) {
    const last = together.at(-1);
    if (last && p.round !== undefined && last[0]!.round === p.round) last.push(p);
    else together.push([p]);
  }
  return together.map((of) => ({
    parts: of,
    total: sum(of, "total"),
    done: sum(of, "done"),
    seconds: sum(of, "seconds"),
    secondsLeft: sum(of, "secondsLeft"),
  }));
}

/** The part that Continue opens, by its place in `parts`. -1 when there is none. */
export function openPart({ next, parts }: TodayView): number {
  if (!next) return -1;
  const isOpen = (p: Part | undefined) => !!p && p.done < p.total;
  if ("review" in next) return parts.findIndex((p) => p.kind === "cards" && isOpen(p));
  // A lesson that can't be asked yet can stand before the one that opens.
  const named = parts[next.index - 1];
  return named?.kind === "lesson" && isOpen(named) ? next.index - 1 : parts.findIndex(isOpen);
}

const inMinutes = (seconds: number) => plural(Math.max(1, Math.round(seconds / 60)), "minute");
const about = (seconds: number, begun: boolean) =>
  `About ${inMinutes(seconds)}${begun ? " left" : ""}`;

/** What Continue opens: the part, or the whole round while its flashcards are open. */
function opens(v: TodayView): Piece | null {
  const at = openPart(v);
  const part = v.parts[at];
  if (!part) return null;
  if (part.kind === "lesson" || part.round === undefined) return piecesOf([part])[0]!;
  return piecesOf(v.parts).find((p) => p.parts.includes(part))!;
}

/** "20 flashcards and 4 sentences": a round, or with `left` what is still open of it. */
function roundLine({ parts }: Piece, left = false): string {
  const said = parts.flatMap((p) => {
    const n = left ? p.total - p.done : p.total;
    if (n === 0) return [];
    return p.kind === "cards" ? [plural(n, "flashcard")] : [partLine(left ? p.left : p.holds)];
  });
  const [first, rest] = said;
  if (!rest) return first ?? "";
  return rest.includes(" and ") ? `${first}, ${rest}` : `${first} and ${rest}`;
}

export const PART_NAMES = { cards: "Flashcards", lesson: "Lesson" } as const;

/** A finished day: its flashcards, its lessons and the minutes they took. */
export function doneLine({ parts, spentMinutes }: TodayView): string {
  const cards = sum(
    parts.filter((p) => p.kind === "cards"),
    "total",
  );
  const lessons = parts.filter((p) => p.kind === "lesson").length;
  return [
    cards > 0 ? plural(cards, "flashcard") : "",
    lessons > 0 ? plural(lessons, "lesson") : "",
    plural(Math.max(1, spentMinutes), "minute"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The first line of the opened list. Null on an empty day, and while nothing is known. */
export function lessonsLine(v: TodayView): string | null {
  const { total, done, finished } = v.progress;
  if (total === 0 || v.counting) return null;
  return finished ? doneLine(v) : about(sum(v.parts, "secondsLeft"), done > 0);
}

/** How long the part that Continue opens takes. Null without one, and while nothing is known. */
export function nextLine(v: TodayView): string | null {
  const piece = v.counting ? null : opens(v);
  return piece && about(piece.secondsLeft, piece.done > 0);
}

/** What the part that Continue opens holds, or what is left of it. Null while that is not known. */
export function nextHolds(v: TodayView): string | null {
  const piece = opens(v);
  if (!piece) return null;
  // While the server is asked about words, only the parts it is not asked about are known.
  if (v.counting && (v.holds.length !== v.parts.length || !v.holds[openPart(v)])) return null;
  const { parts, done, total } = piece;
  const [part] = parts;
  if (part!.kind === "lesson")
    return done > 0 ? `You stopped after ${done} of ${total}` : partLine(part!.holds);
  return part!.round === undefined ? holdsLine(part!.left) : roundLine(piece, true);
}

/**
 * The card's line on a day back (TX-back). The second sentence speaks of the words that are due,
 * so it stays out when the day's list has none. Null on other days.
 */
export function awayLine({ plan }: TodayView): string | null {
  if (!plan.away) return null;
  const first = `You were away for ${plural(plan.away.days, "day")}.`;
  const due = plan.steps.some((s) =>
    s.items.some((i) => isItemRef(i) && ["c", "x"].includes(parseRef(i).type)),
  );
  return due
    ? `${first} Your words come back little by little, with only a few new ones at first.`
    : first;
}

/** The day on which the last of the weather went. */
export const LIT_AGAIN = "The lighthouse is lit again.";

/** Says once why the lighthouse has weathered. */
export const WEATHER_NOTE =
  "While you were away, the lighthouse weathered. Your flashcards and lessons repair it, one part at a time.";

/** The rows of the opened list: the parts of the day, or its rounds. */
export function stepLines({ parts }: TodayView): { name: string; line: string; done: boolean }[] {
  return piecesOf(parts).map((piece) => {
    const { done, total, seconds } = piece;
    const part = piece.parts[0]!;
    const round = part.round !== undefined;
    return {
      name: round ? roundLine(piece) : PART_NAMES[part.kind],
      line:
        done >= total
          ? `All ${total} done`
          : done > 0
            ? `${done} of ${total} done`
            : round
              ? about(seconds, false)
              : partLine(part.holds),
      done: done >= total,
    };
  });
}

/** The button for new words after the list, or on a day that had none (`finished` false). */
export const moreNewWords = (n: number, finished: boolean): string =>
  `Learn ${n} ${finished ? "more " : ""}new ${n === 1 ? "word" : "words"}`;

/**
 * What comes back tomorrow; null when that is nothing. It names no new story: the story of the day
 * arrives on its own day, and until then nobody knows whether this learner can read it (90%).
 */
export function tomorrowLine({ items }: { items: number }): string | null {
  if (items === 0) return null;
  return `Tomorrow: ${plural(items, "word")} ${items === 1 ? "comes" : "come"} back.`;
}
