import type { KeyValueStorage } from "@app/ai";

/** Keep the first plan for each language until the study day rolls over. */
export function createStudyDayPlan<T>(
  lane: string,
  storage?: KeyValueStorage,
  ready?: () => Promise<boolean>,
) {
  const plans = new Map<string, { day: number; value: Promise<T> }>();
  return (lang: string, day: number, build: () => Promise<T>): Promise<T> => {
    const current = plans.get(lang);
    if (current?.day === day) return current.value;
    const key = `vuurtoren.today.${lane}.${lang}`;
    const stored = (): T | undefined => {
      try {
        const saved = JSON.parse(storage?.getItem(key) ?? "null") as {
          day: number;
          value: T;
        } | null;
        if (saved?.day === day) return saved.value;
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
        if (plans.get(lang)?.day === day) storage?.setItem(key, JSON.stringify({ day, value }));
      } catch {
        // The in-memory plan still holds for this app instance.
      }
      return value;
    })().catch((error: unknown) => {
      if (plans.get(lang)?.day === day) plans.delete(lang);
      throw error;
    });
    plans.set(lang, { day, value });
    return value;
  };
}
