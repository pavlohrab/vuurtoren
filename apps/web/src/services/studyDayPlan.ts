import type { KeyValueStorage } from "@app/ai";

/**
 * Keep the first plan for each language until the study day rolls over. `library` names the
 * database it was built from (its device id): a restored library has a new one, and must not
 * reuse the old library's plan for the rest of the day.
 */
export function createStudyDayPlan<T>(
  lane: string,
  storage?: KeyValueStorage,
  ready?: () => Promise<boolean>,
  library?: () => string,
) {
  const plans = new Map<string, { day: number; id: string; value: Promise<T> }>();
  return (lang: string, day: number, build: () => Promise<T>): Promise<T> => {
    const id = library?.() ?? "";
    const current = plans.get(lang);
    if (current?.day === day && current.id === id) return current.value;
    const key = `vuurtoren.today.${lane}.${lang}`;
    const stored = (): T | undefined => {
      try {
        const saved = JSON.parse(storage?.getItem(key) ?? "null") as {
          day: number;
          value: T;
          library?: string;
        } | null;
        if (saved?.day === day && (saved.library ?? "") === id) return saved.value;
      } catch {
        // A missing or unreadable local plan can be rebuilt.
      }
    };
    const value = (async () => {
      const existing = stored();
      if (existing !== undefined) return existing;
      const save = (await ready?.()) ?? true;
      const built = await build();
      if (!save) {
        if (plans.get(lang)?.day === day) plans.delete(lang);
        return built;
      }
      // Another tab may have already saved today's plan while this one was loading it.
      const value = stored() ?? built;
      try {
        if (plans.get(lang)?.day === day)
          storage?.setItem(key, JSON.stringify({ day, value, ...(id ? { library: id } : {}) }));
      } catch {
        // The in-memory plan still holds for this app instance.
      }
      return value;
    })().catch((error: unknown) => {
      if (plans.get(lang)?.day === day) plans.delete(lang);
      throw error;
    });
    plans.set(lang, { day, id, value });
    return value;
  };
}
