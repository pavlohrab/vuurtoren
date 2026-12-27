/**
 * The day's lesson that ended in this tab last, until Today has shown it. A lesson by choice and
 * one of a grammar topic do not come here. A reload forgets it.
 */
let finished: { at: number; index: number } | null = null;

/** Lesson `index` of the day went to its end. One that was left does not come here. */
export function lessonFinished(index: number): void {
  finished = { at: Date.now(), index };
}
let answered: number | null = null;
/** A flashcard of the day was answered. Today needs it when they are left before their end. */
export function cardsAnswered(): void {
  answered = Date.now();
}
export const lastAnswered = (): number | null => answered;
export const lastFinished = (): { at: number; index: number } | null => finished;
export function forgetFinished(): void {
  finished = null;
  answered = null;
}
