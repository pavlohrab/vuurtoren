/** What the ends of the day read from the database, so that they are the same after a reload. */
import { noteWithListedArticle } from "@app/anki";
import { type ItemRef, parseRef, stripHtml } from "@app/core";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";

export function createTodayEnds(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "firstDayWords" | "lookedUpInLesson"> {
  const { repo } = deps;
  return {
    async firstDayWords() {
      const plan = (await deps.list.listNow())?.plan;
      if (!plan) return null;
      const items = plan.steps.flatMap((s) => s.items).map(parseRef);
      const keys = items.flatMap((p) => (p.type === "n" ? [p.key] : []));
      if (keys.length < items.length) return null;
      const lang = await deps.lang();
      const [active, started] = await Promise.all([
        repo.lastActiveAt(lang, plan.day),
        repo.nativeCardFacts(lang),
      ]);
      // Cards of another app bring the answers of earlier days with them.
      if (active !== null || started.some((c) => (c.schedule?.lastReview ?? 0) < plan.day))
        return null;

      const cardOf = new Map<string, number>();
      for (const { key, card, answeredToday } of await repo.nativeKeyCards(lang, keys, plan.day))
        if (answeredToday && !cardOf.has(key)) cardOf.set(key, card.id);
      const listed = await deps.starterWords();
      const words = await Promise.all(
        keys.map(async (key) => {
          const id = cardOf.get(key);
          const view = id === undefined ? null : await repo.nativeCard(lang, id);
          if (!view) return [];
          // As Review shows the word: with the article of the list.
          const note = await noteWithListedArticle(listed, view.note);
          const at = view.notetype.fields.indexOf(view.notetype.vocab?.word ?? "");
          const word = stripHtml(note.fields[Math.max(0, at)] ?? "").trim();
          const article = note.article ? `${note.article} ` : "";
          const shown = word.toLowerCase().startsWith(article) ? word : `${article}${word}`;
          return [{ key, word: shown, gloss: note.gloss ?? "" }];
        }),
      );
      return words.flat();
    },

    async lookedUpInLesson(refs) {
      const plan = (await deps.list.listNow())?.plan;
      if (!plan) return [];
      const lang = await deps.lang();
      // One of a later day is from when the clock of a device was ahead.
      const lookups = [...(await repo.lessonLookups(lang))].filter(
        ([, at]) => at >= plan.day && at < plan.dayEnd,
      );
      if (lookups.length === 0) return [];
      const own = new Set<ItemRef>(refs);
      // The words of a lesson can be pressed once an exercise has its answer.
      const first = (await repo.answersBetween(lang, plan.day, plan.dayEnd)).find((a) =>
        a.planRefs?.some((r) => own.has(r)),
      );
      return first ? lookups.flatMap(([key, at]) => (at >= first.at ? [key] : [])) : [];
    },
  };
}
