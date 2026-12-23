/** How long the numbers of the day wait for a server that is silent. */
export const SILENT_MS = 10_000;

/**
 * One limit for several waits, counted from now. When it is over, the wait that is on gives `late`
 * and nothing more is asked. The answer to a request already sent is dropped here. `onLate` is called
 * when a request took too long, with whether an answer of the server came in the end.
 */
export function timeLimit(ms: number, onLate?: (came: Promise<boolean>) => void) {
  const end = performance.now() + ms;
  let over = false;
  return {
    over: () => over,
    /** `isAnswer` tells an answer from what `ask` gives when the server is away. */
    async wait<T>(
      ask: () => Promise<T>,
      late: T,
      isAnswer: (got: T) => boolean = (got) => got !== late,
    ): Promise<T> {
      const left = end - performance.now();
      if (left <= 0) over = true;
      if (over) return late;
      const asked = ask();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = new Promise<T>((done) => {
        timer = setTimeout(() => {
          over = true;
          onLate?.(asked.then(isAnswer, () => false));
          done(late);
        }, left);
      });
      try {
        return await Promise.race([asked, stop]);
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
 * at once for a minute, so that a silent server holds up the learner once. When its late answer comes
 * after all, they have their time again.
 */
export function serverLimits(now: () => number) {
  let silentAt = -Infinity;
  let silences = 0;
  return (ms: number): TimeLimit =>
    now() - silentAt < SILENCE_MS
      ? timeLimit(Math.min(ms, IN_SILENCE_MS))
      : timeLimit(ms, (came) => {
          silentAt = now();
          const mine = ++silences;
          void came.then((yes) => {
            // The answer to an older question says nothing about a newer silence.
            if (yes && mine === silences) silentAt = -Infinity;
          });
        });
}
