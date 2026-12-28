import { createSaveLine } from "../saveLine.js";

/**
 * The cards answered in this review session, kept while the app is open: leaving the review
 * (Feedback, Back) and coming back still brings back a card whose answer was taken back.
 */
export type Retries = { day: number; ids: readonly number[] } | undefined;

let kept: Retries;

export const keptRetries = (): Retries => kept;

export function keepRetries(r: Retries): void {
  kept = r;
}

const line = createSaveLine();

/** The last answer or undo that is still being saved; null when all are. */
export const reviewLine = line.last;

/** Saves answers and undos one after another, in the order they were given. */
export const inReviewLine = line.run;

export function forgetRetries(): void {
  kept = undefined;
  line.forget();
}
