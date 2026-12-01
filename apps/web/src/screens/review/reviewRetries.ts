/**
 * P3 · The cards answered in this review session, kept while the app is open: leaving the
 * review (Feedback, Back) and coming back still brings the missed ones back after their wait.
 */
export type Retries = { day: number; ids: readonly number[] } | undefined;

let kept: Retries;

export const keptRetries = (): Retries => kept;

export function keepRetries(r: Retries): void {
  kept = r;
}

export function forgetRetries(): void {
  kept = undefined;
}
