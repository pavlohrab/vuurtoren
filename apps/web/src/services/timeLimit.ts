/** How long the numbers of the day wait for a server that is silent. */
export const SILENT_MS = 10_000;

/**
 * One limit for several waits, counted from now. When it is over, the wait that is on gives `late`
 * and nothing more is asked. The answer to a request already sent is dropped here. `onLate` is called
 * when a request took too long.
 */
export function timeLimit(ms: number, onLate?: () => void) {
  const end = performance.now() + ms;
  let over = false;
  return {
    over: () => over,
    async wait<T>(ask: () => Promise<T>, late: T): Promise<T> {
      const left = end - performance.now();
      if (left <= 0) over = true;
      if (over) return late;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = new Promise<T>((done) => {
        timer = setTimeout(() => {
          over = true;
          onLate?.();
          done(late);
        }, left);
      });
      try {
        return await Promise.race([ask(), stop]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
export type TimeLimit = ReturnType<typeof timeLimit>;

/** How long a server that was silent is not waited for again. */
const SILENCE_MS = 60_000;
/** Within a silence, what is on the device still gets this long to answer. */
const IN_SILENCE_MS = 500;

/**
 * Limits for waits on one server. After one that was too short for it, the next ones are over almost
 * at once for a minute, so that a silent server holds up the learner once.
 */
export function serverLimits(now: () => number) {
  let silentAt = -Infinity;
  return (ms: number): TimeLimit =>
    now() - silentAt < SILENCE_MS
      ? timeLimit(Math.min(ms, IN_SILENCE_MS))
      : timeLimit(ms, () => (silentAt = now()));
}
