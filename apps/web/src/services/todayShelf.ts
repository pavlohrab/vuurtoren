/** The stories and news to read. */
import { minutesFor } from "../screens/reader/bookMath.js";
import { pickStory } from "../screens/library/dailyPick.js";
import { readingWpm } from "../textPages.js";
import type { DailyCard } from "./news.js";
import { routePlace } from "./routePlace.js";
import type { ShelfEntry, TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** A text is offered when this share of its words is known. */
const KNOWN_FROM = 0.9;
const NEWS_AT_MOST = 2;

export function createTodayShelf(deps: TodayDataDeps): Pick<TodayDataServices, "todayShelf"> {
  async function entry(kind: ShelfEntry["kind"], card: DailyCard): Promise<ShelfEntry | null> {
    const known = await deps.coverageOf(card.date, card.slug);
    if (known < KNOWN_FROM) return null;
    const { date, slug, title, level, words, sources, opened } = card;
    const minutes = minutesFor(words, readingWpm());
    const { coverArtwork } = card;
    const art = coverArtwork === undefined ? {} : { coverArtwork };
    return { kind, date, slug, title, level, words, minutes, known, sources, opened, ...art };
  }

  async function todayShelf(): Promise<ShelfEntry[]> {
    const stop = await routePlace(deps.repo, await deps.lang(), await deps.profile());
    if (stop === "B2") return [];
    // The newest stored day. Nothing with Daily off or another language than Dutch.
    const [day] = await deps.services().newsShelf({ later: true });
    if (!day) return [];
    const shelf: ShelfEntry[] = [];
    const story = pickStory(day.stories, stop);
    const first = story && (await entry("story", story));
    if (first) shelf.push(first);
    if (stop === "A1") return shelf;
    const news = await Promise.all(day.news.map((card) => entry("news", card)));
    return [...shelf, ...news.filter((e) => e !== null).slice(0, NEWS_AT_MOST)];
  }

  return { todayShelf };
}
