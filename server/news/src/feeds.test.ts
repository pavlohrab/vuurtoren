import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { factsOf, feedPool, parseRss } from "./feeds.js";

const nu = readFileSync(new URL("./fixtures/nu.xml", import.meta.url), "utf8");
const rtl = readFileSync(new URL("./fixtures/rtl.xml", import.meta.url), "utf8");
const now = new Date("2026-12-03T12:00:00Z");

describe("parseRss", () => {
  it("decodes entities and CDATA and strips tags", () => {
    const items = parseRss(nu, "NU.nl");
    expect(items).toHaveLength(6);
    expect(items[0]?.title).toBe("Bakkers & slagers klagen over hoge energiekosten");
    expect(items[0]?.summary).not.toMatch(/[<>]/);
    expect(items[0]?.summary).toContain("zegt de brancheorganisatie");
    expect(items[0]?.source).toBe("NU.nl");
    expect(items[0]?.url).toBe("https://www.voorbeeld-nu.test/economie/1001/bakkers-slagers.html");
    expect(items[0]?.published.toISOString()).toBe("2026-12-03T11:00:00.000Z");
  });

  it("strips escaped tags and gives an empty summary when there is none", () => {
    const xml = `<rss><channel><item><title>A</title><link>https://x.test/a</link><description>Zie &lt;a href="https://x.test"&gt;hier&lt;/a&gt; meer.</description><pubDate>Thu, 03 Dec 2026 10:00:00 +0100</pubDate></item></channel></rss>`;
    expect(parseRss(xml, "NU.nl")[0]?.summary).toBe("Zie hier meer.");
    expect(parseRss(nu, "NU.nl")[4]?.summary).toBe("");
  });
});

describe("parseRss edge cases", () => {
  const rss = (item: string) => `<rss><channel>${item}</channel></rss>`;

  it("leaves an out-of-range numeric entity as it is", () => {
    const [item] = parseRss(
      rss(
        "<item><title>Prijs &#99999999; omhoog &#x110000;</title><link>https://x.test/a</link></item>",
      ),
      "NU.nl",
    );
    expect(item?.title).toBe("Prijs &#99999999; omhoog &#x110000;");
  });

  it("parses an item that has attributes", () => {
    const items = parseRss(
      rss('<item rdf:about="x"><title>Met attribuut</title><link>https://x.test/b</link></item>'),
      "NU.nl",
    );
    expect(items.map((i) => i.title)).toEqual(["Met attribuut"]);
  });
});

describe("feedPool", () => {
  const pool = feedPool(nu, rtl, now);

  it("keeps NU first, then RTL, with consecutive ids", () => {
    expect(pool.map((i) => i.id)).toEqual([0, 1, 2, 3, 4]);
    expect(pool.map((i) => i.source)).toEqual([
      "NU.nl",
      "NU.nl",
      "NU.nl",
      "RTL Nieuws",
      "RTL Nieuws",
    ]);
  });

  it("drops RTL boulevard, items over 24 h old and short summaries", () => {
    const urls = pool.map((i) => i.url);
    expect(urls.some((u) => u.includes("/boulevard/"))).toBe(false);
    expect(pool.some((i) => i.title === "Oude krant van gisteren")).toBe(false);
    expect(pool.some((i) => i.title === "Scholen krijgen extra les over geld")).toBe(false);
    expect(pool.some((i) => i.title === "Winkelcentrum eerder dicht na storing")).toBe(false);
    expect(pool.some((i) => i.title === "Kort bericht over het weer")).toBe(false);
    expect(pool.some((i) => i.title.startsWith("Video |"))).toBe(false);
  });

  it("caps the pool at 160 items", () => {
    const one = `<item><title>T</title><link>https://x.test/n</link><description>${"woord ".repeat(14)}</description><pubDate>Thu, 03 Dec 2026 10:00:00 +0100</pubDate></item>`;
    const big = `<rss><channel>${one.repeat(200)}</channel></rss>`;
    const out = feedPool(big, "", now);
    expect(out).toHaveLength(160);
    expect(out[159]?.id).toBe(159);
  });
});

describe("factsOf", () => {
  it("writes one line per item", () => {
    const text = factsOf(feedPool(nu, rtl, now).slice(1, 2));
    expect(text).toBe(
      "NU.nl: Trein tussen Utrecht en Arnhem rijdt vandaag niet. Door een storing aan een wissel rijdt er vandaag geen trein tussen Utrecht en Arnhem. Reizigers kunnen gebruikmaken van een bus, maar de reistijd is ruim een uur langer dan normaal.",
    );
    expect(factsOf(feedPool(nu, rtl, now)).split("\n")).toHaveLength(5);
  });
});
