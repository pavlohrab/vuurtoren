/** How long the numbers of the day wait for a server that is silent. */
export const SILENT_MS = 10_000;

/**
 * One limit for several waits, counted from now. When it is over, the wait that is on gives `late`
 * and nothing more is asked. The answer to a request already sent is dropped here.
 */
export function timeLimit(ms: number) {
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
