/**
 * The words that Review can go on with after the day's list, as cards: the next new words (244), and
 * the words met while reading. A word without a card gets it with its first answer (wordCards.ts).
 */
import { isIgnored, parseRef, splitMeaningKey, wordsHere } from "@app/core";
import type { TodayDataDeps, TodayDataServices } from "./todayTypes.js";
import { levelKeys, newWordOrder } from "./todayInput.js";
import type { WordCards } from "./wordCards.js";

/** The new words of one run. */
const MORE = 10;

export function createTodayCards(
  deps: TodayDataDeps & { wordCards: Pick<WordCards, "ensure"> },
): Pick<TodayDataServices, "moreNewCards" | "metCards"> {
  const { repo } = deps;

  /** The first `most` words that have a card or can get one, in this order. */
  async function firstCards(keys: readonly string[], most: number): Promise<number[]> {
    const ids: number[] = [];
    for (let from = 0; from < keys.length && ids.length < most; from += most) {
      const next = keys.slice(from, from + most);
      const { made } = await deps.wordCards.ensure(next);
      ids.push(...next.flatMap((key) => made.get(key) ?? []));
    }
    return [...new Set(ids)].slice(0, most);
  }

  /** The next new words: those looked up in a lesson first, then as the day's list takes them. */
  async function newKeys(): Promise<string[]> {
    const lang = await deps.lang();
    const now = await deps.list.listNow();
    if (!now) return [];
    const { plan } = now;
    const listed = plan.steps.flatMap((s) => s.items).map(parseRef);
    const cards = new Set(listed.flatMap((p) => (p.type === "c" ? [p.cardId] : [])));
    const [fresh, infos, items, started, profile, answers, moved, lookups, ofLevel] =
      await Promise.all([
        repo.nativeFresh(lang),
        repo.words(lang, { statesOnly: true }),
        repo.practiceDue(lang),
        repo.nativeCardFacts(lang),
        deps.profile(),
        repo.answersBetween(lang, plan.day, plan.dayEnd),
        repo.nativeWordsNow(lang),
        repo.lessonLookups(lang),
        levelKeys(deps.starterWords, plan.stop),
      ]);
    /** The word of a key, under the name it has after a merge. */
    const wordOf = (key: string) => splitMeaningKey(moved.get(key) ?? key).lemma;
    const info = new Map(infos.map((w) => [w.key, w]));
    const practiced = new Set(items.map((i) => i.key));
    const cardKeys = new Set(started.flatMap((c) => c.key ?? []));
    // On the list, done or not, or answered today: a word is asked once a day.
    const taken = new Set([
      ...[...fresh, ...started].flatMap((c) => (c.key && cards.has(c.id) ? [wordOf(c.key)] : [])),
      ...listed.flatMap((p) => ("key" in p ? [wordOf(p.key)] : [])),
      ...answers.filter((a) => !a.fromTopic).map((a) => wordOf(a.key)),
    ]);
    const looked = [...lookups]
      .map(([key, at]) => ({ key: moved.get(key) ?? key, at }))
      .filter(
        ({ key }) =>
          !cardKeys.has(key) &&
          !practiced.has(key) &&
          info.get(key)?.state !== "known" &&
          !isIgnored(key, (k) => info.get(k)?.state === "ignored"),
      )
      .sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1))
      .map(({ key }) => key);
    const order = newWordOrder({
      fresh,
      info,
      practiced,
      cardKeys,
      stop: plan.stop,
      starterFrom: profile.starterFrom ?? 1,
      ofLevel,
    });
    return [...looked, ...order].filter((key) => {
      const word = wordOf(key);
      if (taken.has(word)) return false;
      taken.add(word);
      return true;
    });
  }

  return {
    async moreNewCards() {
      if (!wordsHere(await deps.profile())) return [];
      return firstCards(await newKeys(), MORE);
    },
    async metCards(place = "practice") {
      if (!wordsHere(await deps.profile())) return [];
      const { met } = await deps.services().slips(place, { asCards: true });
      return firstCards(met?.keys ?? [], met?.keys.length ?? 0);
    },
  };
}
