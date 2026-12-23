/** Answers on their way to be saved, also of a lesson that was left. */
const saves = new Set<Promise<unknown>>();

export function saving<T>(save: Promise<T>): Promise<T> {
  saves.add(save);
  const over = () => void saves.delete(save);
  save.then(over, over);
  return save;
}

export const isSaving = (): boolean => saves.size > 0;

/** Resolves when no answer is on its way to be saved. */
export async function answersSaved(): Promise<void> {
  while (saves.size > 0) await Promise.allSettled(saves);
}
