import { describe, expect, it } from "vitest";
import { newsRef, newsRefOf, newsTextId, createNewsSource, newsBaseUrl } from "./news.js";
import fixture from "./news.fixture.json";

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse("2026-12-03T20:00:00Z");

function memStorage() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

function day(date: string, analyzerVersion?: string) {
  const extras = analyzerVersion ? { ...fixture.extras, analyzerVersion } : fixture.extras;
  return { ...fixture, date, extras };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

/** A fake data host: path under baseUrl -> body (undefined is a 404, a string is sent as is). */
function fakeFetch(files: Record<string, unknown>) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const name = url.replace("https://x/news/nl/", "");
    const body = files[name];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "string") return new Response(body, { status: 200 });
    return json(body);
  }) as unknown as typeof fetch;
  return { f, calls };
}

function index(...dates: string[]) {
  return {
    lang: "nl",
    days: dates.map((date) => ({ date, items: 1, analyzerVersion: "x" })),
  };
}

const baseUrl = "https://x/news/nl";

describe("news refs", () => {
  it("newsRefOf parses news refs and rejects story refs", () => {
    expect(newsRef("2026-12-03", "a-b")).toBe("news:2026-12-03:a-b");
    expect(newsRefOf("news:2026-12-03:a-b")).toEqual({ date: "2026-12-03", slug: "a-b" });
    expect(newsRefOf("story:a-b")).toBeNull();
    expect(newsRefOf("a-b")).toBeNull();
    expect(newsRefOf(null)).toBeNull();
    expect(newsRefOf(undefined)).toBeNull();
    expect(newsTextId("nl", "2026-12-03", "a-b")).toBe("news:nl:2026-12-03:a-b");
  });

  it("builds the default base url from the data host", () => {
    expect(newsBaseUrl()).toMatch(/\/news\/nl$/);
  });
});

describe("createNewsSource", () => {
  it("fetches the index and new days, then serves from cache within the hour", async () => {
    const storage = memStorage();
    const { f, calls } = fakeFetch({
      "index.json": index("2026-12-03"),
      "2026-12-03.json": day("2026-12-03"),
    });
    let now = NOW;
    const src = createNewsSource({ fetch: f, storage, now: () => now, baseUrl });
    const days = await src.days();
    expect(calls).toEqual([`${baseUrl}/index.json`, `${baseUrl}/2026-12-03.json`]);
    expect(days).toHaveLength(1);
    const item = days[0]![0]!;
    expect(item.kind).toBe("news");
    expect(item.date).toBe("2026-12-03");
    expect(item.sources.length).toBeGreaterThan(0);
    expect(item.tokens.length).toBeGreaterThan(0);

    now += 30 * 60 * 1000;
    const again = await src.days();
    expect(calls).toHaveLength(2);
    expect(again[0]![0]!.slug).toBe(item.slug);

    expect(await src.item("2026-12-03", item.slug)).toMatchObject({ slug: item.slug });
    expect(await src.item("2026-12-03", "nope")).toBeNull();
    expect(await src.item("2026-12-01", item.slug)).toBeNull();
    expect(calls).toHaveLength(2);

    now += 31 * 60 * 1000;
    await src.days();
    expect(calls).toEqual([
      `${baseUrl}/index.json`,
      `${baseUrl}/2026-12-03.json`,
      `${baseUrl}/index.json`,
    ]);
  });

  it("a 404 or HTML answer keeps the cached days", async () => {
    const storage = memStorage();
    const ok = fakeFetch({
      "index.json": index("2026-12-03"),
      "2026-12-03.json": day("2026-12-03"),
    });
    await createNewsSource({ fetch: ok.f, storage, now: () => NOW, baseUrl }).days();

    let later = NOW;
    for (const files of [{}, { "index.json": "<!doctype html><html></html>" }]) {
      later += 2 * 3600 * 1000;
      const bad = fakeFetch(files);
      const days = await createNewsSource({
        fetch: bad.f,
        storage,
        now: () => later,
        baseUrl,
      }).days();
      expect(bad.calls).toEqual([`${baseUrl}/index.json`]);
      expect(days).toHaveLength(1);
    }
    later += 2 * 3600 * 1000;
    const down = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    const days = await createNewsSource({ fetch: down, storage, now: () => later, baseUrl }).days();
    expect(days).toHaveLength(1);
  });

  it("returns no days when nothing is cached and the host answers 404", async () => {
    const { f } = fakeFetch({});
    const src = createNewsSource({ fetch: f, storage: memStorage(), now: () => NOW, baseUrl });
    expect(await src.days()).toEqual([]);
  });

  it("drops cached days older than 7 days", async () => {
    const storage = memStorage();
    const old = new Date(NOW - 8 * DAY).toISOString().slice(0, 10);
    const edge = new Date(NOW - 6 * DAY).toISOString().slice(0, 10);
    storage.setItem(`vuurtoren.news.nl.${old}`, JSON.stringify(day(old)));
    storage.setItem(`vuurtoren.news.nl.${edge}`, JSON.stringify(day(edge)));
    storage.setItem("other.key", "1");
    const { f } = fakeFetch({ "index.json": index() });
    const days = await createNewsSource({ fetch: f, storage, now: () => NOW, baseUrl }).days();
    expect(days.map((d) => d[0]!.date)).toEqual([edge]);
    expect(storage.getItem(`vuurtoren.news.nl.${old}`)).toBeNull();
    expect(storage.getItem("other.key")).toBe("1");
    expect(storage.getItem("vuurtoren.news.nl.checked")).not.toBeNull();
  });

  it("unpacked items keep pairs only when analyzerVersion matches extras", async () => {
    const { f } = fakeFetch({
      "index.json": index("2026-12-03", "2026-12-02"),
      "2026-12-03.json": day("2026-12-03"),
      "2026-12-02.json": day("2026-12-02", "a1-other"),
    });
    const days = await createNewsSource({
      fetch: f,
      storage: memStorage(),
      now: () => NOW,
      baseUrl,
    }).days();
    expect(days.map((d) => d[0]!.date)).toEqual(["2026-12-03", "2026-12-02"]);
    expect(days[0]![0]!.pairs?.length).toBeGreaterThan(0);
    expect(days[0]![0]!.grammar).toBeDefined();
    expect(days[1]![0]!.pairs).toBeUndefined();
    expect(days[1]![0]!.grammar).toBeUndefined();
  });

  it("waits an hour after a failed index request too", async () => {
    const storage = memStorage();
    const bad = fakeFetch({});
    const src = createNewsSource({ fetch: bad.f, storage, now: () => NOW, baseUrl });
    await src.days();
    await src.days();
    expect(bad.calls).toEqual([`${baseUrl}/index.json`]);
  });

  it("skips and removes a cached day with a malformed item", async () => {
    const storage = memStorage();
    const bad = { ...day("2026-12-02"), items: [{ slug: "x", tokens: "nope", content: 1 }] };
    storage.setItem("vuurtoren.news.nl.2026-12-02", JSON.stringify(bad));
    storage.setItem("vuurtoren.news.nl.2026-12-03", JSON.stringify(day("2026-12-03")));
    storage.setItem("vuurtoren.news.nl.checked", String(NOW));
    const { f } = fakeFetch({});
    const src = createNewsSource({ fetch: f, storage, now: () => NOW, baseUrl });
    expect((await src.days()).map((d) => d[0]!.date)).toEqual(["2026-12-03"]);
    expect(storage.getItem("vuurtoren.news.nl.2026-12-02")).toBeNull();
    storage.setItem("vuurtoren.news.nl.2026-12-02", JSON.stringify(bad));
    expect(await src.item("2026-12-02", "x")).toBeNull();
  });
});
