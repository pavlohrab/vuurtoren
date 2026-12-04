// RSS reading for the daily news job. Only title, summary and link are used; an article
// page is never fetched.

export interface FeedItem {
  id: number;
  source: "NU.nl" | "RTL Nieuws";
  title: string;
  summary: string;
  url: string;
  published: Date;
}

const DAY_MS = 24 * 3600 * 1000;
const MIN_SUMMARY_WORDS = 12;
const MAX_POOL = 160;

const ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    if (dec || hex) {
      const code = dec ? Number(dec) : parseInt(hex, 16);
      // An out-of-range number stays as written; one bad item must not stop the run.
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[String(name).toLowerCase()] ?? all;
  });
}

// CDATA first, then entities (feeds escape their HTML), then tags, then spacing.
function clean(s: string): string {
  return decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseRss(xml: string, source: FeedItem["source"]): Omit<FeedItem, "id">[] {
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map((m) => {
    const body = m[1] ?? "";
    const tag = (t: string) =>
      clean(body.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] ?? "");
    return {
      source,
      title: tag("title"),
      summary: tag("description"),
      url: tag("link"),
      published: new Date(tag("pubDate")),
    };
  });
}

// The last 24 h of both feeds: NU first, then RTL (news links only), each in feed order.
export function feedPool(nu: string, rtl: string, now: Date): FeedItem[] {
  const since = now.getTime() - DAY_MS;
  return [
    ...parseRss(nu, "NU.nl"),
    ...parseRss(rtl, "RTL Nieuws").filter((i) => i.url.includes("/nieuws/")),
  ]
    .filter(
      (i) =>
        i.published.getTime() >= since &&
        i.summary.split(" ").filter(Boolean).length >= MIN_SUMMARY_WORDS,
    )
    .slice(0, MAX_POOL)
    .map((i, id) => ({ ...i, id }));
}

export function factsOf(items: FeedItem[]): string {
  return items.map((i) => `${i.source}: ${i.title}. ${i.summary}`).join("\n");
}
