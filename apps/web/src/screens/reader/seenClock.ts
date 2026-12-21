/**
 * What was on screen long enough to count as read (`SEEN_MS`, packages/core reading/seen.ts).
 * Book and Scroll report the range of the text's characters on screen once it settles (the turn
 * finished, the scroll stopped). Its time starts then; it is written once, when the learner
 * leaves it or the app hides, and only if it stayed 2 s. After a small scroll the part still on
 * screen keeps its time; only the newly shown part starts at 0. A scrub, a jump or a fast scroll
 * passes its screens in less, so they are not written.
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
  /** Once the writes sent so far are done: a range whose write gave up no longer counts. */
  settled(): Promise<void>;
  /** The ranges this visit has written, in text order and merged. */
  ranges(): CharRange[];
}

/** `ranges` without `start` to `end`. */
function without(ranges: [number, number][], start: number, end: number): [number, number][] {
  return ranges.flatMap(([s, e]): [number, number][] =>
    e <= start || s >= end
      ? [[s, e]]
      : (
          [
            [s, Math.min(e, start)],
            [Math.max(s, end), e],
          ] as [number, number][]
        ).filter(([a, b]) => b > a),
  );
}

/**
 * `write(start, end, at)` gets each range seen, `at` the moment its 2 s were up; a promise it
 * returns rejects when the write gave up. A visit writes each character once: a range that
 * touches or overlaps what it wrote before writes only its new part, so Book writes one range a
 * page and Scroll about one a screen.
 */
export function seenClock(
  write: (start: number, end: number, at: number) => Promise<unknown> | void,
  now: () => number = Date.now,
): SeenClock {
  /** The parts on screen, in text order, each with the time it came on screen. */
  let shown: (CharRange & { since: number })[] = [];
  let written: [number, number][] = [];
  let stopped = false;
  /** The writes not done yet. */
  const pending = new Set<Promise<unknown>>();

  /** Write one range; if its write gives up, it no longer counts as written. */
  const send = (start: number, end: number, at: number) => {
    const sent = write(start, end, at);
    if (!sent) return;
    const done = sent.then(
      () => {},
      () => {
        written = without(written, start, end);
      },
    );
    pending.add(done);
    void done.finally(() => pending.delete(done));
  };

  /** A part left the screen: written if it stayed 2 s, only what this visit has not written. */
  const leavePart = (r: CharRange & { since: number }) => {
    if (r.end <= r.start || now() - r.since < SEEN_MS) return;
    const at = r.since + SEEN_MS;
    let from = r.start;
    for (const [s, e] of written) {
      if (e <= from) continue;
      if (s >= r.end) break;
      if (s > from) send(from, s, at);
      from = Math.max(from, e);
    }
    if (from < r.end) send(from, r.end, at);
    written = mergeRanges([...written.map(([start, end]) => ({ start, end })), r]);
  };

  const leave = () => {
    const parts = shown;
    shown = [];
    for (const p of parts) leavePart(p);
  };

  return {
    show(range) {
      if (stopped) return;
      if (!range || range.end <= range.start) {
        leave();
        return;
      }
      const next: (CharRange & { since: number })[] = [];
      let from = range.start;
      for (const p of shown) {
        // What of `p` is still on screen keeps its time; the rest of it left.
        const start = Math.max(p.start, range.start);
        const end = Math.min(p.end, range.end);
        if (end <= start) {
          leavePart(p);
          continue;
        }
        leavePart({ start: p.start, end: start, since: p.since });
        leavePart({ start: end, end: p.end, since: p.since });
        if (start > from) next.push({ start: from, end: start, since: now() });
        next.push({ start, end, since: p.since });
        from = end;
      }
      if (from < range.end) next.push({ start: from, end: range.end, since: now() });
      shown = next;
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
    async settled() {
      await Promise.all([...pending]);
    },
    ranges() {
      return written.map(([start, end]) => ({ start, end }));
    },
  };
}
