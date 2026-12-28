/**
 * Book mode's scrub bar: drag along it to jump through the text. A bubble shows where the thumb
 * is (a share of the text); the reader goes there when it is let go. A tick marks each screen
 * with a bookmark, and a drag near one snaps to it.
 */
import { useRef, useState } from "react";
import { snapToTick } from "./annotations/places.js";
import { closeReaderMenu } from "./menuScrim.js";

/** The thumb's width in reader.css, in px: its center runs half of it in from each end. */
const THUMB = 14;
/** A drag this close to a tick lands on it, in px. */
const SNAP_PX = 8;
/** A press that closed a menu moves the slider once it has gone this far, in px. */
const MOVE_PX = 10;

/** Where the thumb's center is at `share` of the track. */
const at = (share: number) => `calc(${share * 100}% + ${(0.5 - share) * THUMB}px)`;

export function BookScrub({
  pages,
  current,
  onJump,
  label = (n) => `Page ${n + 1}`,
  ticks = [],
}: {
  pages: number;
  /** What the bubble says for position `n` (from 0). */
  label?: (n: number) => string;
  /** The page shown now, from 0. */
  current: number;
  onJump: (page: number) => void;
  /** The screens with a bookmark, from 0. */
  ticks?: readonly number[];
}) {
  const [drag, setDrag] = useState<number | null>(null);
  // The pointer that drags and where it is, so the range's own value (a whole page) can't undo
  // the snap.
  const pointer = useRef<{ id: number; x: number } | null>(null);
  // Where a press closed a menu: a tap there goes nowhere, a move goes on as a drag.
  const closing = useRef<number | null>(null);
  if (pages < 2) return null;
  const value = drag ?? current + 1;
  const commit = () => {
    pointer.current = null;
    if (drag === null) return;
    setDrag(null);
    if (drag - 1 !== current) onJump(drag - 1);
  };
  /** The page under the pointer at `x`, snapped to a tick within SNAP_PX. */
  const pageAt = (input: HTMLElement, x: number) => {
    const r = input.getBoundingClientRect();
    const perPage = (r.width - THUMB) / (pages - 1);
    if (!(perPage > 0)) return null;
    const exact = Math.max(0, Math.min(pages - 1, (x - r.left - THUMB / 2) / perPage));
    const snapped = snapToTick(exact, ticks, SNAP_PX, perPage);
    return (snapped === exact ? Math.round(exact) : snapped) + 1;
  };
  const follow = (e: React.PointerEvent<HTMLInputElement>) => {
    if (pointer.current?.id !== e.pointerId) return;
    pointer.current.x = e.clientX;
    if (closing.current !== null) {
      if (Math.abs(e.clientX - closing.current) < MOVE_PX) return;
      closing.current = null;
    }
    const page = pageAt(e.currentTarget, e.clientX);
    if (page !== null) setDrag(page);
  };
  const say = (n: number) => (ticks.includes(n) ? `${label(n)}, bookmark` : label(n));
  const share = (value - 1) / (pages - 1);
  return (
    <div className="book-scrub">
      {[...new Set(ticks)].map((t) => (
        <span
          key={t}
          className="book-scrub-tick"
          aria-hidden
          style={{ left: at(t / (pages - 1)) }}
        />
      ))}
      <input
        type="range"
        min={1}
        max={pages}
        step={1}
        value={value}
        aria-label="Where in the text"
        aria-valuetext={say(value - 1)}
        onChange={(e) => {
          if (closing.current !== null) return;
          const page = pointer.current && pageAt(e.currentTarget, pointer.current.x);
          setDrag(page ?? Number(e.target.value));
        }}
        onPointerDown={(e) => {
          closing.current = closeReaderMenu() ? e.clientX : null;
          pointer.current = { id: e.pointerId, x: e.clientX };
          follow(e);
        }}
        onPointerMove={follow}
        onPointerUp={() => {
          commit();
          // A screen reader may set the value next, with no press or key.
          closing.current = null;
        }}
        onPointerCancel={() => {
          pointer.current = null;
          closing.current = null;
        }}
        onKeyDown={() => (closing.current = null)}
        onKeyUp={commit}
        onBlur={commit}
      />
      {drag !== null ? (
        // Over the thumb, and inside the bar at its ends: centered in the middle, hanging right of
        // the first page and left of the last.
        <output
          className="book-scrub-bubble"
          style={{ left: at(share), transform: `translateX(-${share * 100}%)` }}
        >
          {say(drag - 1)}
        </output>
      ) : null}
    </div>
  );
}
