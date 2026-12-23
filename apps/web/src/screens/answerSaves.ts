/** Nothing waits longer than this for one answer to be saved (ms). The save itself goes on. */
const SAVE_WAIT = 5000;

/** Answers on their way to be saved, also of a lesson that was left. */
const saves = new Set<Promise<unknown>>();

export function saving<T>(save: Promise<T>): Promise<T> {
  let late: ReturnType<typeof setTimeout>;
  const over = Promise.race([
    save.catch(() => {}),
    new Promise((r) => (late = setTimeout(r, SAVE_WAIT))),
  ]).then(() => {
    clearTimeout(late);
    saves.delete(over);
  });
  saves.add(over);
  return save;
}

export const isSaving = (): boolean => saves.size > 0;

/** Resolves when no answer is on its way to be saved. */
export async function answersSaved(): Promise<void> {
  while (saves.size > 0) await Promise.all(saves);
}
