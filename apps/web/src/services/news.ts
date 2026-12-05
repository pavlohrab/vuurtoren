/**
 * The daily news (Dutch): the day files the data host publishes under `news/nl/`, fetched
 * at most once an hour and kept in the browser's storage for a week. A day holds news items
 * and the story of the day (A2 and B1). Reading never shows an error: when the host is down or
 * answers something else than JSON, the cached days are used.
 */
import {
  type BundledStory,
  type ExtrasMeta,
  type PackedStory,
  type StoryLevel,
  unpackStory,
} from "./stories.js";

interface NewsSource {
  name: string;
  title: string;
  url: string;
}

/** A news item is written from reports; a story is fiction written for the day, with no sources. */
type DailyKind = "news" | "story";

export interface NewsItem extends Omit<BundledStory, "kind"> {
  kind: DailyKind;
  date: string;
  sources: NewsSource[];
  published: string;
}

/** A card of the Daily shelf: a news item or a story, with what the learner opened. */
export interface DailyCard {
  date: string;
  slug: string;
  title: string;
  summary: string;
  words: number;
  level: StoryLevel;
  /** The names of the reports it was written from (none for a story). */
  sources: string[];
  /** A Library text of it exists. */
  opened: boolean;
  /** Different words in it that are new to the learner. */
  newWords: number;
  /** Its cover artwork, the same the library gives its text once opened (coverArtwork.ts). */
  coverArtwork?: number;
}

/** One day of the Daily shelf: its news items and its stories. */
export interface NewsDay {
  date: string;
  news: DailyCard[];
  stories: DailyCard[];
}

/** What a news text or story credits: its kind, its day and the reports it was written from. */
export interface NewsCredit {
  kind: DailyKind;
  date: string;
  sources: NewsSource[];
}

/**
 * The credit stored with a news text or story (TextMetaUpdated `credit`), or null when it has
 * none. A credit stored before stories existed has no kind: it is news.
 */
export function readNewsCredit(json: string | undefined): NewsCredit | null {
  try {
    const c = JSON.parse(json ?? "null") as Partial<NewsCredit> | null;
    return c && typeof c.date === "string" && Array.isArray(c.sources)
      ? { kind: c.kind === "story" ? "story" : "news", date: c.date, sources: c.sources }
      : null;
  } catch {
    return null;
  }
}

/** The source ref a news text carries: `news:<date>:<slug>`. */
export function newsRef(date: string, slug: string): string {
  return `news:${date}:${slug}`;
}

/** The date and slug of a news ref; null for any other ref. */
export function newsRefOf(ref?: string | null): { date: string; slug: string } | null {
  const m = /^news:(\d{4}-\d{2}-\d{2}):(.+)$/.exec(ref ?? "");
  return m ? { date: m[1]!, slug: m[2]! } : null;
}

/** The text id of an opened news item, the same on every device. */
export function newsTextId(lang: string, date: string, slug: string): string {
  return `news:${lang}:${date}:${slug}`;
}

/** Where the Dutch news is published (the data host, as for the dictionary packs). */
export function newsBaseUrl(): string {
  const host =
    (import.meta.env["VITE_DATA_URL"] as string | undefined) ?? "https://data.vuurtoren.app";
  return `${host}/news/nl`;
}

const PREFIX = "vuurtoren.news.nl.";
const CHECKED = `${PREFIX}checked`;
const CHECK_EVERY = 3600 * 1000;
const KEEP = 7 * 24 * 3600 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface PackedNewsItem extends PackedStory {
  sources: NewsSource[];
  published: string;
}

interface DayFile {
  date: string;
  extras?: ExtrasMeta;
  items: PackedNewsItem[];
}

interface Deps {
  fetch: typeof fetch;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
  now: () => number;
  baseUrl: string;
}

export function createNewsSource(deps: Deps): {
  days(): Promise<NewsItem[][]>;
  item(date: string, slug: string): Promise<NewsItem | null>;
} {
  const { storage } = deps;

  /** The JSON at a path of the host, or null for any failure (offline, 404, HTML). */
  async function get(path: string): Promise<unknown> {
    try {
      // Revalidate with the host each time (ETag), so a new day is not hidden by a heuristic cache.
      // The CDN in front of the host ignores that and served a day-old index (5 Dec), so the hour
      // is in the URL too: each check is a new URL there.
      const hour = Math.floor(deps.now() / CHECK_EVERY);
      const res = await deps.fetch(`${deps.baseUrl}/${path}?h=${hour}`, { cache: "no-cache" });
      if (!res.ok) return null;
      return (await res.json()) as unknown;
    } catch {
      return null;
    }
  }

  function cachedDates(): string[] {
    const dates: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(PREFIX) && DATE.test(k.slice(PREFIX.length))) {
        dates.push(k.slice(PREFIX.length));
      }
    }
    return dates;
  }

  function read(date: string): DayFile | null {
    try {
      const day = JSON.parse(storage.getItem(PREFIX + date) ?? "null") as DayFile | null;
      return day && Array.isArray(day.items) ? day : null;
    } catch {
      return null;
    }
  }

  /** Storage can be full: then the day is not kept and the cached ones are still served. */
  function store(key: string, value: string): void {
    try {
      storage.setItem(key, value);
    } catch {
      // Nothing to do; the next check tries again.
    }
  }

  /** The cached day matches its index entry (same item count and analyzer version). */
  function current(date: string, entry: { items?: unknown; analyzerVersion?: unknown }): boolean {
    const day = read(date);
    return (
      !!day &&
      day.items.length === entry.items &&
      day.extras?.analyzerVersion === entry.analyzerVersion
    );
  }

  async function refresh(): Promise<void> {
    const checked = Number(storage.getItem(CHECKED));
    if (checked && deps.now() - checked < CHECK_EVERY) return;
    // Written before the request so a failed attempt also waits an hour.
    store(CHECKED, String(deps.now()));
    const index = (await get("index.json")) as {
      days?: { date?: unknown; items?: unknown; analyzerVersion?: unknown }[];
    } | null;
    if (!index || !Array.isArray(index.days)) return;
    for (const entry of index.days) {
      const { date } = entry ?? {};
      if (typeof date !== "string" || !DATE.test(date) || current(date, entry)) continue;
      if (deps.now() - Date.parse(date) > KEEP) continue;
      const day = (await get(`${date}.json`)) as DayFile | null;
      if (day && Array.isArray(day.items)) store(PREFIX + date, JSON.stringify(day));
    }
  }

  function unpack(day: DayFile, date: string): NewsItem[] {
    return day.items.map((p) => ({
      ...unpackStory(p, day.extras),
      kind: p.kind === "story" ? ("story" as const) : ("news" as const),
      date,
      sources: p.sources,
      published: p.published,
    }));
  }

  function prune(): void {
    for (const date of cachedDates()) {
      if (deps.now() - Date.parse(date) > KEEP) storage.removeItem(PREFIX + date);
    }
  }

  return {
    async days() {
      await refresh();
      prune();
      return cachedDates()
        .sort()
        .reverse()
        .flatMap((date) => {
          const day = read(date);
          if (!day) return [];
          try {
            return [unpack(day, date)];
          } catch {
            storage.removeItem(PREFIX + date);
            return [];
          }
        });
    },
    async item(date, slug) {
      const day = DATE.test(date) ? read(date) : null;
      if (!day) return null;
      try {
        return unpack(day, date).find((i) => i.slug === slug) ?? null;
      } catch {
        return null;
      }
    },
  };
}
