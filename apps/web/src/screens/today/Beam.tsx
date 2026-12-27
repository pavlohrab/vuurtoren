/** The day as light: the lighthouse, and a segment for each part of the day that fills as it is done. */
import type { CSSProperties } from "react";
import type { Weather } from "../../services/todayTypes.js";
import type { TodayView } from "../../services/types.js";
import { piecesOf } from "../../todayText.js";
import { Lighthouse } from "./Lighthouse.js";
import { coneLevel } from "./weathering.js";
import "./beam.css";

type Parts = TodayView["parts"];

/** Before a segment, px: between lessons or rounds, and between the flashcards and a lesson. */
const GAP = 3;
const KIND_GAP = 7;
/** The least of the beam that one segment takes. */
const LEAST = 1 / 24;

/**
 * How long each segment is, the room before it, and how much of it is done. One empty segment while
 * nothing is known of the day.
 */
function segmentsOf(parts: Parts): { size: number; gap: number; fill: number }[] {
  const pieces = piecesOf(parts);
  if (pieces.length === 0) return [{ size: 1, gap: 0, fill: 0 }];
  const least = sum(pieces.map((p) => p.seconds)) * LEAST;
  const kind = (i: number) => (pieces[i]!.parts.length > 1 ? "round" : pieces[i]!.parts[0]!.kind);
  return pieces.map((p, i) => ({
    size: Math.max(least, p.seconds),
    gap: i === 0 ? 0 : kind(i) === kind(i - 1) ? GAP : KIND_GAP,
    fill: p.done < p.total ? p.done / p.total : 1,
  }));
}

const sum = (numbers: number[]) => numbers.reduce((a, n) => a + n, 0);

/** How many segments are done: 1.5 is the first one and half of the second. */
export function segmentsDone(parts: Parts): number {
  const pieces = piecesOf(parts);
  const at = pieces.findIndex((p) => p.done < p.total);
  return at < 0 ? pieces.length : at + pieces[at]!.done / pieces[at]!.total;
}

/** The segment of the part at place `index` of the day, both from 1. 0 when there is none. */
export function segmentOf(parts: Parts, index: number): number {
  const part = parts[index - 1];
  return part ? piecesOf(parts).findIndex((p) => p.parts.includes(part)) + 1 : 0;
}

/**
 * What there is to see of the segments done since Today showed the day last. A part of a segment is
 * nothing yet, and the last of the day's `segments` lights it all.
 */
export function beamChange(
  before: number | null,
  now: number,
  segments = Infinity,
): "none" | "segment" | "lit" {
  if (before === null || Math.floor(now) <= Math.floor(before)) return "none";
  return now >= segments ? "lit" : "segment";
}

/** The day's `parts` as light. None of them is a day that is still read. */
export function Beam({
  parts,
  lit = false,
  weather = null,
}: {
  parts: Parts;
  /** The lamp burns before the first answer too. */
  lit?: boolean;
  /** The weather on the lighthouse; the beam's light is weaker while some of it is left. */
  weather?: Weather | null;
}) {
  const segments = segmentsOf(parts);
  const done = segmentsDone(parts);
  // The light reaches as far as the first open segment. A later one can have work too, after the
  // setting that mixes flashcards and exercises was switched in the middle of a day.
  const lead = segments.map((_, i) => Math.max(0, Math.min(1, done - i)));
  const share = sum(segments.map((p, i) => p.size * lead[i]!)) / sum(segments.map((p) => p.size));
  // The cone starts at the lantern (26 px before the track) and ends where that fill ends, so it
  // counts the gaps it has passed.
  const passed = sum(segments.map((p, i) => (lead[i]! > 0 ? p.gap : 0)));
  const gaps = sum(segments.map((p) => p.gap));
  const half = 4 + 4 * share;
  const level = coneLevel(weather);
  return (
    <div className="td-beam" aria-hidden="true">
      {done > 0 ? (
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
      <Lighthouse weather={weather} lit={lit || segments.some((p) => p.fill > 0)} />
      <span className="td-beam-track">
        {segments.map(({ size, gap, fill }, i) => (
          <span className="td-beam-seg" key={i} style={{ flexGrow: size, marginLeft: gap }}>
            <i className="td-beam-fill" style={{ "--f": String(fill) } as CSSProperties} />
          </span>
        ))}
      </span>
    </div>
  );
}
