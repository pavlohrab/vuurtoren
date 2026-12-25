/** The day as light: the lighthouse, and a segment for each lesson that fills as it is done. */
import type { CSSProperties } from "react";
import type { Weather } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { Lighthouse } from "./Lighthouse.js";
import { coneLevel } from "./weathering.js";
import "./beam.css";

type Holds = TodayView["holds"];

/** Before a segment, px: in one step of the list, and where another step begins. */
const GAP = 3;
const STEP_GAP = 7;
/** A shorter lesson is drawn as long as this many items. */
const LEAST = 3;

/** How long each segment is, and the room before it. All equal while a lesson's size is not known. */
function piecesOf(
  lessons: number,
  holds: Holds,
  steps: readonly number[],
): { size: number; gap: number }[] {
  const known = holds.flatMap((h) => (h ? [h] : []));
  if (known.length !== lessons)
    return Array.from({ length: lessons }, (_, i) => ({ size: 1, gap: i ? GAP : 0 }));
  return known.map((h, i) => {
    const before = known[i - 1];
    const sameStep = before && before.grammar > 0 === h.grammar > 0 && steps[i - 1] === steps[i];
    return {
      size: Math.max(LEAST, h.cards + h.newWords + h.exercises + h.checks + h.grammar),
      gap: !before ? 0 : sameStep ? GAP : STEP_GAP,
    };
  });
}

const sum = (numbers: number[]) => numbers.reduce((a, n) => a + n, 0);

/**
 * What there is to see of the lessons done since Today showed the day last. A part of a lesson is
 * nothing yet, and the last of the day's `lessons` lights it all.
 */
export function beamChange(
  before: number | null,
  now: number,
  lessons = Infinity,
): "none" | "segment" | "lit" {
  if (before === null || Math.floor(now) <= Math.floor(before)) return "none";
  return now >= lessons ? "lit" : "segment";
}

/** `done` counts lessons: 2.5 is two and a half. `holds` is what today() says of each lesson. */
export function Beam({
  lessons,
  done,
  lit,
  holds = [],
  steps = [],
  weather = null,
}: {
  lessons: number;
  done: number;
  lit: boolean;
  holds?: Holds;
  /** The step of each lesson (`lessonSteps` of today()). */
  steps?: readonly number[];
  /** The weather on the lighthouse; the beam's light is weaker while some of it is left. */
  weather?: Weather | null;
}) {
  const pieces = piecesOf(lessons, holds, steps);
  const fills = pieces.map((_, i) => Math.max(0, Math.min(1, done - i)));
  const share =
    lessons > 0
      ? sum(pieces.map((p, i) => p.size * fills[i]!)) / sum(pieces.map((p) => p.size))
      : 0;
  // The cone starts at the lantern (26 px before the track) and ends where the fill ends, so it
  // counts the gaps it has passed.
  const passed = sum(pieces.map((p, i) => (fills[i]! > 0 ? p.gap : 0)));
  const gaps = sum(pieces.map((p) => p.gap));
  const half = 4 + 4 * share;
  const level = coneLevel(weather);
  return (
    <div className="td-beam" aria-hidden="true">
      {lit && done > 0 ? (
        <i
          className="td-beam-cone"
          style={{
            top: 23 - half,
            height: 2 * half,
            width: `calc(${26 + passed}px + (100% - ${50 + gaps}px) * ${share.toFixed(4)})`,
            ...(level < 1 && { opacity: level }),
          }}
        />
      ) : null}
      <Lighthouse weather={weather} lit={lit} />
      <span className="td-beam-track">
        {pieces.map(({ size, gap }, i) => (
          <span className="td-beam-seg" key={i} style={{ flexGrow: size, marginLeft: gap }}>
            <i className="td-beam-fill" style={{ "--f": String(fills[i]) } as CSSProperties} />
          </span>
        ))}
      </span>
    </div>
  );
}
