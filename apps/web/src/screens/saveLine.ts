/**
 * Saves given one after another, in their order. The line is the app's, not the screen's: leaving
 * the screen stops nothing. A job handles its own errors.
 */
export function createSaveLine() {
  let line: Promise<void> | null = null;
  return {
    /** The last job that is still running or waiting; null when all are done. */
    last: (): Promise<void> | null => line,
    run(job: () => Promise<void>): Promise<void> {
      const mine = line ? line.then(job) : job();
      line = mine;
      void mine.then(() => {
        if (line === mine) line = null;
      });
      return mine;
    },
    forget(): void {
      line = null;
    },
  };
}
