/**
 * The cards answered in this review session, kept while the app is open: leaving the review
 * (Feedback, Back) and coming back still brings the missed ones back after their wait.
 */
export type Retries = { day: number; ids: readonly number[] } | undefined;

let kept: Retries;

export const keptRetries = (): Retries => kept;

export function keepRetries(r: Retries): void {
  kept = r;
}

/** The last answer or undo that is still being saved; null when all are. */
let line: Promise<void> | null = null;

export const reviewLine = (): Promise<void> | null => line;

/**
 * Saves answers and undos one after another, in the order they were given. The line is the app's,
 * not the screen's: leaving Review stops nothing. `job` handles its own errors.
 */
export function inReviewLine(job: () => Promise<void>): Promise<void> {
  const mine = line ? line.then(job) : job();
  line = mine;
  void mine.then(() => {
    if (line === mine) line = null;
  });
  return mine;
}

export function forgetRetries(): void {
  kept = undefined;
  line = null;
}
