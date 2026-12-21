/**
 * What was on screen long enough to count as read (`SEEN_MS`, packages/core reading/seen.ts).
 * Book and Scroll report the range of the text's characters on screen once it settles (the turn
 * finished, the scroll stopped). Its time starts then; it is written once, when the learner
 * leaves it or the app hides, and only if it stayed 2 s. A scrub, a jump or a fast scroll passes
 * its screens in less, so they are not written.
 */
import { type CharRange, SEEN_MS, mergeRanges } from "@app/core";

export interface SeenClock {
  /** The range settled on screen now, or null when no text shows (the end card). */
  show(range: CharRange | null): void;
  /** The app hides or closes: the range on screen counts if its 2 s are up. */
  hide(): void;
  /** Mark as not read: the range on screen counts as `hide` says, then nothing until `go`. */
  stop(): void;
  go(): void;
  /**
   * The share of characters `start` to `end` this visit has written, counted from where it
   * started reading (a text opened at its saved place counts its page from there).
   */
  seenOf(start: number, end: number): number;
}

/**
 * `write(start, end, at)` gets each range seen, `at` the moment its 2 s were up. A visit writes
 * each character once: a range that touches or overlaps what it wrote before writes only its new
 * part, so Book writes one range a page and Scroll about one a screen.
 */
export function seenClock(
  write: (start: number, end: number, at: number) => void,
  now: () => number = Date.now,
): SeenClock {
  let shown: (CharRange & { since: number }) | null = null;
  let written: [number, number][] = [];
  let stopped = false;

  const leave = () => {
    const r = shown;
    shown = null;
    if (!r || now() - r.since < SEEN_MS) return;
    const at = r.since + SEEN_MS;
    // The parts of `r` this visit has not written yet.
    let from = r.start;
    for (const [s, e] of written) {
      if (e <= from) continue;
      if (s >= r.end) break;
      if (s > from) write(from, s, at);
      from = Math.max(from, e);
    }
    if (from < r.end) write(from, r.end, at);
    written = mergeRanges([...written.map(([start, end]) => ({ start, end })), r]);
  };

  return {
    show(range) {
      if (stopped) return;
      if (range && shown && range.start === shown.start && range.end === shown.end) return;
      leave();
      shown = range && range.end > range.start ? { ...range, since: now() } : null;
    },
    hide: leave,
    stop() {
      leave();
      stopped = true;
    },
    go() {
      stopped = false;
    },
    seenOf(start, end) {
      const from = Math.max(start, written[0]?.[0] ?? start);
      if (end <= from) return 0;
      let n = 0;
      for (const [s, e] of written) n += Math.max(0, Math.min(e, end) - Math.max(s, from));
      return n / (end - from);
    },
  };
}
