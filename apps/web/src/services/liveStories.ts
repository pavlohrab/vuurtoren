/**
 * The Stories shelf over the repository: the bundled graded stories with the learner's coverage,
 * and opening one, which adds it to Your texts as a normal text (once) with its bundled analysis,
 * so it reads at once and offline, and the bundle's word pairs and grammar hits for
 * side by side and the grammar marks. The daily news and the story of the day (Dutch) open
 * the same way, from the cached day files, and go on the Daily shelf.
 */
import type { AnalyzedToken, GrammarHit, LearnerModel } from "@app/core";
import { type TextBundle, type VuurtorenRepository, contentHash, takeTurn } from "@app/db";
import type { TextAnalysis } from "@app/nlp-client";
import type { AlignedMeaning } from "./liveDictionary.js";
import {
  type DailyCard,
  type NewsDay,
  type NewsItem,
  type NewsCredit,
  newsRef,
  newsRefOf,
  newsTextId,
  readNewsCredit,
} from "./news.js";
import { coverArtworkFor } from "./coverArtwork.js";
import { pairedEnglish } from "./livePairs.js";
import { starterRanks } from "./textLevel.js";
import {
  type BundledStory,
  type StoryCover,
  type StorySentencePairs,
  loadShelf,
  loadStories,
  shelfCovers,
  storyCovers,
  storyEnglish,
  storyGrammar,
  storyPairs,
  storyCoverage,
  storyNewWords,
  storyRef,
  storySlugOf,
  type StoryLevel,
  setProfileStart,
} from "./stories.js";

/** A text in Your texts, as far as finding its story goes. */
type StoryTextRef = { content: string; sourceRef?: string | undefined };

export interface LiveStoriesDeps {
  repo: VuurtorenRepository;
  /** The learner model (cached by the learner cache). */
  model: () => Promise<LearnerModel>;
  /** The learner's language. */
  lang: () => Promise<string>;
  /** The start level of the profile, which a device that joined has from the sync. */
  startLevel?: () => Promise<StoryLevel | null>;
  /** Bundled stories; the app's chunk by default (tests pass their own). */
  stories?: () => Promise<BundledStory[]>;
  /** The cached daily news; without it there is none. */
  news?: {
    days(): Promise<NewsItem[][]>;
    item(date: string, slug: string): Promise<NewsItem | null>;
  };
  /** The learner's Daily switch (a per-device reader pref); off, the news is never fetched. */
  daily?: () => boolean;
}

/**
 * The shelf opened news texts and stories go on (named Daily when made): the same id on every
 * device, so sync sees one shelf. The learner may rename it; once deleted it stays deleted (a
 * later ShelfCreated for a deleted id is ignored, see `projectShelves`).
 */
const newsShelfId = (lang: string): string => `news:${lang}`;

/**
 * A text's bundled analysis, to store for a text another device added. Stamped as old as an
 * analysis can be, so it never replaces that device's own (which may be of a newer analyzer)
 * when the two meet in sync, and that device's analysis replaces it here.
 */
export function asOldest(text: { id: string; content: string }, a: TextAnalysis): TextBundle {
  return {
    textId: text.id,
    contentHash: contentHash(text.content),
    analyzerVersion: a.analyzerVersion ?? null,
    analyzedAt: 0,
    tokens: a.tokens,
    grammar: null,
    extras: null,
  };
}

export function createLiveStories(deps: LiveStoriesDeps) {
  const stories = deps.stories ?? loadStories;
  const opening = new Map<string, Promise<string>>();

  /**
   * Your texts, with one text per story. Each device used to make its own copy of a story, and
   * sync kept them all: the copies go now, the one read furthest stays (the lowest id on a tie,
   * so every device keeps the same one).
   */
  async function textsOnePerStory() {
    const texts = await deps.repo.listTexts();
    const bySlug = new Map<string, typeof texts>();
    for (const t of texts) {
      const slug = storySlugOf(t.sourceRef);
      if (slug) bySlug.set(slug, [...(bySlug.get(slug) ?? []), t]);
    }
    const gone = new Set<string>();
    for (const copies of bySlug.values()) {
      if (copies.length < 2) continue;
      const keep = [...copies].sort(
        (a, b) => b.lastSegment - a.lastSegment || (a.id < b.id ? -1 : 1),
      )[0]!;
      for (const t of copies) {
        if (t.id === keep.id) continue;
        await deps.repo.append({ type: "TextDeleted", textId: t.id });
        gone.add(t.id);
      }
    }
    return gone.size ? texts.filter((t) => !gone.has(t.id)) : texts;
  }

  async function storyShelf(): Promise<StoryCover[]> {
    const [model, texts, rank] = await Promise.all([
      deps.model(),
      textsOnePerStory(),
      starterRanks().catch(() => null),
    ]);
    // Last, so that a level saved while the rest was read is not set back.
    setProfileStart((await deps.startLevel?.()) ?? null);
    // The shelf's small summary; the full stories load when one opens. Tests that pass their own
    // stories get covers from those.
    if (deps.stories) return storyCovers(await deps.stories(), model, texts, rank);
    return shelfCovers(await loadShelf(), model, texts, rank);
  }

  async function addStory(slug: string): Promise<string> {
    const had = (await textsOnePerStory()).find((t) => storySlugOf(t.sourceRef) === slug);
    if (had) {
      // Another device may have added it: the text synced here, its analysis did not.
      await keepBundledAnalysis(had.id);
      return had.id;
    }
    const story = (await stories()).find((s) => s.slug === slug);
    if (!story) throw new Error(`There is no story "${slug}".`);
    // The same id on every device, so sync sees one text, not one per device.
    const textId = `story:${await deps.lang()}:${slug}`;
    // One write, because a retry finds the text and returns, so its level must already be there.
    await deps.repo.appendAll([
      {
        type: "TextImported",
        textId,
        title: story.title,
        lang: await deps.lang(),
        source: { kind: "paste", ref: storyRef(slug) },
        content: story.content,
        outline: [],
      },
      { type: "TextMetaUpdated", textId, patch: { level: story.level } },
    ]);
    await deps.repo.saveTextAnalysis({
      textId,
      contentHash: contentHash(story.content),
      tokens: story.tokens,
      analyzerVersion: story.analyzerVersion,
    });
    return textId;
  }

  /** The story's text in Your texts: added on first open, the same text afterwards. */
  function openStory(slug: string): Promise<string> {
    const running = opening.get(slug);
    if (running) return running;
    const p = addStory(slug).finally(() => opening.delete(slug));
    opening.set(slug, p);
    return p;
  }

  /** The story's or news item's English per analysed sentence of a text (empty otherwise). */
  async function storyLines(
    text: { content: string; sourceRef?: string | undefined },
    tokens: Parameters<typeof storyEnglish>[2],
  ): Promise<Map<number, string>> {
    const story = await bundledFor(text.sourceRef);
    return story ? storyEnglish(story, text.content, tokens) : new Map();
  }

  /**
   * A story word's English from the bundle's word pairs (no server): the words it pairs with, and
   * how sure the pairing is. Undefined for other texts, or a word with no pair; null for a pair
   * that is no meaning.
   */
  async function storyAlign(
    text: StoryTextRef,
    tokens: AnalyzedToken[],
    i: number,
  ): Promise<AlignedMeaning | null | undefined> {
    const t = tokens[i];
    if (!t) return undefined;
    return pairedEnglish((await storySentencePairs(text, tokens)).get(t.sent), tokens, i);
  }

  /**
   * The bundled story or the cached news item of a text's source ref, with its English, pairs
   * and grammar hits; null for any other text, or news whose day is no longer cached.
   */
  async function bundledFor(ref: string | undefined): Promise<BundledStory | NewsItem | null> {
    const slug = storySlugOf(ref);
    if (slug) return (await stories()).find((s) => s.slug === slug) ?? null;
    const news = newsRefOf(ref);
    return news && deps.news ? deps.news.item(news.date, news.slug) : null;
  }

  /**
   * The bundled analysis of a story or news text, if its content is the bundle's (a changed
   * text never gets the bundle's tokens); null otherwise.
   */
  async function bundledAnalysis(text: StoryTextRef): Promise<TextAnalysis | null> {
    const bundle = await bundledFor(text.sourceRef);
    if (!bundle || contentHash(bundle.content) !== contentHash(text.content)) return null;
    return { tokens: bundle.tokens, analyzerVersion: bundle.analyzerVersion };
  }

  /**
   * For a text that is already here: store its bundled analysis if it has none. False when
   * there is no such text.
   */
  async function keepBundledAnalysis(textId: string): Promise<boolean> {
    const text = await deps.repo.getText(textId);
    if (!text) return false;
    if (text.tokens) return true;
    const analysis = await bundledAnalysis(text);
    if (analysis) await deps.repo.saveTextBundle(asOldest(text, analysis));
    return true;
  }

  /**
   * The cached days, newest first, each split into its news and its stories, with what the
   * learner opened (Dutch only). Nothing, and no request, with the Daily switch off. With
   * `later` nobody waits for it: the texts are read after what the open screen needs.
   */
  async function newsShelf(opts?: { later?: boolean }): Promise<NewsDay[]> {
    if (deps.daily && !deps.daily()) return [];
    const lang = await deps.lang();
    if (lang !== "nl" || !deps.news) return [];
    const repo = opts?.later ? takeTurn(deps.repo, () => "later") : deps.repo;
    const [days, model, texts] = await Promise.all([
      deps.news.days(),
      deps.model(),
      repo.listTexts(),
    ]);
    const ids = new Set(texts.map((t) => t.id));
    const card = (i: NewsItem): DailyCard => ({
      date: i.date,
      slug: i.slug,
      title: i.title,
      summary: i.summary,
      words: i.words,
      level: i.level,
      sources: i.sources.map((s) => s.name),
      opened: ids.has(newsTextId(lang, i.date, i.slug)),
      newWords: storyNewWords(i, model),
      // The text it becomes once opened (addNews), so the card shows that text's cover.
      ...coverArtworkFor(
        {
          id: newsTextId(lang, i.date, i.slug),
          title: i.title,
          sourceKind: "paste",
          sourceRef: newsRef(i.date, i.slug),
        },
        i.content,
      ),
    });
    return days
      .filter((items) => items.length > 0)
      .map((items) => ({
        date: items[0]!.date,
        news: items.filter((i) => i.kind === "news").map(card),
        stories: items.filter((i) => i.kind === "story").map(card),
      }));
  }

  /** The share of a cached news item or story of the day that is known; 0 when it is gone. */
  async function newsKnown(date: string, slug: string): Promise<number> {
    const item = await deps.news?.item(date, slug);
    return item ? storyCoverage(item, await deps.model()) : 0;
  }

  async function addNews(date: string, slug: string): Promise<string> {
    const lang = await deps.lang();
    // The same id on every device, so sync sees one text, not one per device.
    const textId = newsTextId(lang, date, slug);
    if (await keepBundledAnalysis(textId)) return textId;
    const item = await deps.news?.item(date, slug);
    if (!item) throw new Error(`There is no news item "${slug}" on ${date}.`);
    // The credit goes with the text (and syncs), so it stays after the day leaves the cache.
    const credit: NewsCredit = { kind: item.kind, date, sources: item.sources };
    const shelfId = newsShelfId(lang);
    const hasShelf = (await deps.repo.shelves()).some((s) => s.id === shelfId);
    // One write, because a retry finds the text and returns, so its credit and shelf must already be there.
    await deps.repo.appendAll([
      {
        type: "TextImported",
        textId,
        title: item.title,
        lang,
        source: { kind: "paste", ref: newsRef(date, slug) },
        content: item.content,
        outline: [],
      },
      {
        type: "TextMetaUpdated",
        textId,
        patch: { level: item.level, credit: JSON.stringify(credit) },
      },
      ...(hasShelf ? [] : [{ type: "ShelfCreated" as const, shelfId, name: "Daily" }]),
      { type: "ShelfTextAdded", shelfId, textIds: [textId] },
    ]);
    await deps.repo.saveTextAnalysis({
      textId,
      contentHash: contentHash(item.content),
      tokens: item.tokens,
      analyzerVersion: item.analyzerVersion,
    });
    return textId;
  }

  /** A news item's text in Your texts: added on first open, the same text afterwards. */
  function openNews(date: string, slug: string): Promise<string> {
    const key = newsRef(date, slug);
    const running = opening.get(key);
    if (running) return running;
    const p = addNews(date, slug).finally(() => opening.delete(key));
    opening.set(key, p);
    return p;
  }

  /**
   * The kind, date and reports of a news text or story: stored with the text, else (a text
   * opened before the credit was stored) from the cached day.
   */
  async function newsItem(ref: string): Promise<NewsCredit | null> {
    const news = newsRefOf(ref);
    if (!news) return null;
    // News is Dutch only: the text id never follows the profile's language.
    const [text] = await deps.repo.getTexts([newsTextId("nl", news.date, news.slug)]);
    const stored = readNewsCredit(text?.credit);
    if (stored) return stored;
    const item = deps.news ? await deps.news.item(news.date, news.slug) : null;
    return item ? { kind: item.kind, date: item.date, sources: item.sources } : null;
  }

  /** The bundle's English and word pairs per sentence of a story text (empty otherwise). */
  async function storySentencePairs(
    text: StoryTextRef,
    tokens: readonly AnalyzedToken[],
  ): Promise<Map<number, StorySentencePairs>> {
    const story = await bundledFor(text.sourceRef);
    return story ? storyPairs(story, text.content, tokens) : new Map();
  }

  /** The bundle's grammar hits of a story text, or null (another text: ask the server). */
  async function storyTextGrammar(
    text: StoryTextRef,
    tokens: readonly AnalyzedToken[],
  ): Promise<GrammarHit[] | null> {
    const story = await bundledFor(text.sourceRef);
    return story ? storyGrammar(story, text.content, tokens) : null;
  }

  return {
    services: { storyShelf, openStory, newsShelf, openNews, newsItem },
    bundledFor,
    bundledAnalysis,
    newsKnown,
    storyLines,
    storyPairs: storySentencePairs,
    storyAlign,
    storyGrammar: storyTextGrammar,
  };
}
