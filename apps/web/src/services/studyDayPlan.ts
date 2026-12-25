import type { KeyValueStorage } from "@app/ai";

/**
 * Keep the first plan for each language until the study day rolls over. `library` names the
 * database it was built from (its device id): a restored library has a new one, and must not
 * reuse the old library's plan for the rest of the day. `of` names what else the plan goes by, and
 * with another one it is made again. With null that is still to come, and nothing is kept.
 */
export function createStudyDayPlan<T>(
  lane: string,
  storage?: KeyValueStorage,
  ready?: () => Promise<boolean>,
  library?: () => string,
) {
  const plans = new Map<string, { day: number; id: string; value: Promise<T> }>();
  return (
    lang: string,
    day: number,
    build: () => Promise<T>,
    of: string | null = "",
  ): Promise<T> => {
    const id = [library?.() ?? "", ...(of === "" ? [] : [of])].join(" ");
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
    /** Not when a plan of another day or list took its place meanwhile. */
    const isMine = () => plans.get(lang)?.value === value;
    const value: Promise<T> = (async () => {
      const existing = stored();
      if (existing !== undefined) return existing;
      const save = of !== null && ((await ready?.()) ?? true);
      const built = await build();
      if (!save) {
        if (isMine()) plans.delete(lang);
        return built;
      }
      // Another tab may have already saved today's plan while this one was loading it.
      const value = stored() ?? built;
      try {
        if (isMine())
          storage?.setItem(key, JSON.stringify({ day, value, ...(id ? { library: id } : {}) }));
      } catch {
        // The in-memory plan still holds for this app instance.
      }
      return value;
    })().catch((error: unknown) => {
      if (isMine()) plans.delete(lang);
      throw error;
    });
    plans.set(lang, { day, id, value });
    return value;
  };
}
