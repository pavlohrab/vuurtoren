/** The stories and news to read. */
import { minutesFor } from "../screens/reader/bookMath.js";
import { pickStory } from "../screens/library/dailyPick.js";
import { readingWpm } from "../textPages.js";
import type { DailyCard } from "./news.js";
import { routePlace } from "./routePlace.js";
import type { ShelfEntry, TodayDataDeps, TodayDataServices } from "./todayTypes.js";

/** At A1 the story is offered when this share of its words is known. */
export const A1_STORY_FROM = 0.9;

export function createTodayShelf(deps: TodayDataDeps): Pick<TodayDataServices, "todayShelf"> {
  async function entry(kind: ShelfEntry["kind"], card: DailyCard): Promise<ShelfEntry> {
    const known = await deps.coverageOf(card.date, card.slug);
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
    const card = pickStory(day.stories, stop);
    const story = card && (await entry("story", card));
    if (stop === "A1") return story && story.known >= A1_STORY_FROM ? [story] : [];
    const news = await Promise.all(day.news.map((item) => entry("news", item)));
    // The news the learner knows most of first; equal ones keep the day's order.
    news.sort((a, b) => b.known - a.known);
    return story ? [story, ...news] : news;
  }

  return { todayShelf };
}
