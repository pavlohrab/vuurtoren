import { describe, expect, it } from "vitest";
import { newsRef, newsRefOf, newsTextId, createNewsSource, newsBaseUrl } from "./news.js";
import fixture from "./news.fixture.json";
import storyFixture from "./story.fixture.json";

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
    // The path alone: the query only keys the host's edge cache (see the edge cache test).
    calls.push(url.replace(/\?.*$/, ""));
    const name = url.replace("https://x/news/nl/", "").replace(/\?.*$/, "");
    const body = files[name];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (typeof body === "string") return new Response(body, { status: 200 });
    return json(body);
  }) as unknown as typeof fetch;
  return { f, calls };
}

/** The index entry of a fixture day; `over` changes its count or analyzer version. */
function entry(date: string, over: { items?: number; analyzerVersion?: string } = {}) {
  return {
    date,
    items: fixture.items.length,
    analyzerVersion: fixture.extras.analyzerVersion,
    ...over,
  };
}

function index(...dates: (string | ReturnType<typeof entry>)[]) {
  return { lang: "nl", days: dates.map((d) => (typeof d === "string" ? entry(d) : d)) };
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

  it("asks the host to revalidate every fetch, so fresh news is not hours late", async () => {
    const inits: (RequestInit | undefined)[] = [];
    const { f: inner } = fakeFetch({
      "index.json": index("2026-12-03"),
      "2026-12-03.json": day("2026-12-03"),
    });
    const f = ((url: string, init?: RequestInit) => {
      inits.push(init);
      return inner(url);
    }) as unknown as typeof fetch;
    await createNewsSource({ fetch: f, storage: memStorage(), now: () => NOW, baseUrl }).days();
    expect(inits).toHaveLength(2);
    for (const init of inits) expect(init).toEqual({ cache: "no-cache" });
  });

  it("sees a new day although the host's edge cache keeps an old index", async () => {
    // The CDN in front of the data host keeps the first answer for a URL and ignores the
    // browser's revalidation, as data.vuurtoren.app did for the phone's origin (5 Dec).
    let files: Record<string, unknown> = {
      "index.json": index("2026-12-03"),
      "2026-12-03.json": day("2026-12-03"),
    };
    const edge = new Map<string, Response>();
    const f = (async (url: string) => {
      const hit = edge.get(url);
      if (hit) return hit.clone();
      const res = await fakeFetch(files).f(url);
      edge.set(url, res.clone());
      return res;
    }) as unknown as typeof fetch;
    let now = NOW;
    const src = createNewsSource({ fetch: f, storage: memStorage(), now: () => now, baseUrl });
    expect((await src.days()).map((d) => d[0]!.date)).toEqual(["2026-12-03"]);

    files = { ...files, "index.json": index("2026-12-04", "2026-12-03") };
    files["2026-12-04.json"] = day("2026-12-04");
    now += 3600 * 1000;
    expect((await src.days()).map((d) => d[0]!.date)).toEqual(["2026-12-04", "2026-12-03"]);
  });

  it("keeps a story a story, with its level and no sources", async () => {
    const storage = memStorage();
    const withStories = { ...day("2026-12-03"), items: [...fixture.items, ...storyFixture.items] };
    const { f } = fakeFetch({
      "index.json": index(entry("2026-12-03", { items: 3 })),
      "2026-12-03.json": withStories,
    });
    const src = createNewsSource({ fetch: f, storage, now: () => NOW, baseUrl });
    const [items] = await src.days();
    expect(items?.map((i) => [i.kind, i.level, i.sources.length])).toEqual([
      ["news", "A2", 1],
      ["story", "A2", 0],
      ["story", "B1", 0],
    ]);
    expect(await src.item("2026-12-03", "verhaal-2026-12-04-b1")).toMatchObject({
      kind: "story",
      level: "B1",
    });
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

  it("fetches a cached day again when its count or analyzer version changed", async () => {
    const storage = memStorage();
    const first = fakeFetch({
      "index.json": index("2026-12-03", "2026-12-02"),
      "2026-12-03.json": day("2026-12-03"),
      "2026-12-02.json": day("2026-12-02"),
    });
    await createNewsSource({ fetch: first.f, storage, now: () => NOW, baseUrl }).days();

    const later = NOW + 2 * 3600 * 1000;
    const twoItems = { ...day("2026-12-03"), items: [...fixture.items, ...fixture.items] };
    const changed = fakeFetch({
      "index.json": index(
        entry("2026-12-03", { items: 2 }),
        entry("2026-12-02", { analyzerVersion: "a1-other" }),
      ),
      "2026-12-03.json": twoItems,
      "2026-12-02.json": day("2026-12-02", "a1-other"),
    });
    const days = await createNewsSource({
      fetch: changed.f,
      storage,
      now: () => later,
      baseUrl,
    }).days();
    expect(changed.calls).toEqual([
      `${baseUrl}/index.json`,
      `${baseUrl}/2026-12-03.json`,
      `${baseUrl}/2026-12-02.json`,
    ]);
    expect(days[0]).toHaveLength(2);
    expect(days[1]![0]!.pairs).toBeUndefined();
  });

  it("keeps serving the cached days when the storage is full", async () => {
    const storage = memStorage();
    storage.m.set("vuurtoren.news.nl.2026-12-02", JSON.stringify(day("2026-12-02")));
    storage.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const { f, calls } = fakeFetch({
      "index.json": index("2026-12-03", "2026-12-02"),
      "2026-12-03.json": day("2026-12-03"),
    });
    const days = await createNewsSource({ fetch: f, storage, now: () => NOW, baseUrl }).days();
    expect(calls).toContain(`${baseUrl}/2026-12-03.json`);
    expect(days.map((d) => d[0]!.date)).toEqual(["2026-12-02"]);
  });
});
