/** When a lesson ended in this tab, until Today has shown it. A reload forgets it. */
let finishedAt: number | null = null;

/** A lesson went to its end. One that was left does not come here. */
export function lessonFinished(): void {
  finishedAt = Date.now();
}
export const lessonFinishedAt = (): number | null => finishedAt;
export function forgetFinished(): void {
  finishedAt = null;
}
