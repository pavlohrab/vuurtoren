import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { ServicesProvider } from "../../services/context.js";
import { createLiveStories } from "../../services/liveStories.js";
import { createMockServices } from "../../services/mock.js";
import { createNewsSource } from "../../services/news.js";
import fixture from "../../services/news.fixture.json";
import type { AppServices } from "../../services/types.js";
import { NewsCredit } from "./NewsCredit.js";

function show(
  sourceRef: string | undefined,
  services: AppServices = createMockServices({ latencyMs: 0 }),
) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <NewsCredit sourceRef={sourceRef} /> }),
    history: createMemoryHistory(),
  });
  const { container } = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return container;
}

describe("NewsCredit", () => {
  it("credits the reports with the date and links each one to Add text", async () => {
    show("news:2026-12-03:koud-weer-dit-weekend");
    expect(
      await screen.findByText(
        "Written for Vuurtoren from reports by Polderkrant and Radio Duinwijk, 3 December.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Read the full article on Polderkrant" }),
    ).toHaveAttribute(
      "href",
      `/import?tab=web&url=${encodeURIComponent("https://example.nl/nieuws/koud-weekend")}`,
    );
    expect(
      screen.getByRole("link", { name: "Read the full article on Radio Duinwijk" }),
    ).toHaveAttribute(
      "href",
      `/import?tab=web&url=${encodeURIComponent("https://example.nl/radio/koud-weekend")}`,
    );
  });

  it("still credits both reports once the day has left the cache", async () => {
    const date = fixture.date;
    const sources = [
      { name: "NU.nl", title: "Een", url: "https://example.com/nu/a" },
      { name: "RTL Nieuws", title: "Twee", url: "https://example.com/rtl/b" },
    ];
    const day = { ...fixture, items: [{ ...fixture.items[0]!, sources }] };
    const store = new Map([
      [`vuurtoren.news.nl.${date}`, JSON.stringify(day)],
      ["vuurtoren.news.nl.checked", String(Date.parse(`${date}T20:00:00Z`))],
    ]);
    const news = createNewsSource({
      fetch: (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch,
      storage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => void store.set(k, v),
        removeItem: (k) => void store.delete(k),
        key: (i) => [...store.keys()][i] ?? null,
        get length() {
          return store.size;
        },
      },
      now: () => Date.parse(`${date}T20:00:00Z`),
      baseUrl: "https://x/news/nl",
    });
    const live = createLiveStories({
      repo: await createRepository(await createNodeDriver()),
      model: async () => new Map(),
      lang: async () => "nl",
      stories: async () => [],
      news,
    });
    const slug = fixture.items[0]!.slug;
    await live.services.openNews(date, slug);
    store.delete(`vuurtoren.news.nl.${date}`);
    show(`news:${date}:${slug}`, {
      ...createMockServices({ latencyMs: 0 }),
      newsItem: live.services.newsItem,
    });
    expect(
      await screen.findByText(
        "Written for Vuurtoren from reports by NU.nl and RTL Nieuws, 3 December.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Read the full article on NU.nl" })).toHaveAttribute(
      "href",
      `/import?tab=web&url=${encodeURIComponent("https://example.com/nu/a")}`,
    );
    expect(screen.getByRole("link", { name: "Read the full article on RTL Nieuws" })).toBeVisible();
  });

  it("names each outlet once and titles the links of an outlet with several", async () => {
    const sources = [
      { name: "NU.nl", title: "Brug open", url: "https://example.com/a" },
      { name: "NU.nl", title: "Fietsers blij", url: "https://example.com/b" },
      { name: "RTL Nieuws", title: "Nieuwe brug", url: "https://example.com/c" },
      { name: "NOS", title: "Brug klaar", url: "https://example.com/d" },
    ];
    show("news:2026-12-03:brug", {
      ...createMockServices({ latencyMs: 0 }),
      newsItem: async () => ({ kind: "news", date: "2026-12-03", sources }),
    });
    expect(
      await screen.findByText(
        "Written for Vuurtoren from reports by NU.nl, RTL Nieuws, and NOS, 3 December.",
      ),
    ).toBeVisible();
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Read the full article on NU.nl: Brug open",
      "Read the full article on NU.nl: Fietsers blij",
      "Read the full article on RTL Nieuws",
      "Read the full article on NOS",
    ]);
  });

  it("names one outlet once when both reports are from it", async () => {
    const sources = [
      { name: "NU.nl", title: "Brug open", url: "https://example.com/a" },
      { name: "NU.nl", title: "Fietsers blij", url: "https://example.com/b" },
    ];
    show("news:2026-12-03:brug", {
      ...createMockServices({ latencyMs: 0 }),
      newsItem: async () => ({ kind: "news", date: "2026-12-03", sources }),
    });
    expect(
      await screen.findByText("Written for Vuurtoren from reports by NU.nl, 3 December."),
    ).toBeVisible();
  });

  it("credits a story to Vuurtoren with its date and no links", async () => {
    const container = show("news:2026-12-04:verhaal-2026-12-04-a2", {
      ...createMockServices({ latencyMs: 0 }),
      newsItem: async () => ({ kind: "story", date: "2026-12-04", sources: [] }),
    });
    expect(await screen.findByText("Written for Vuurtoren, 4 December.")).toBeVisible();
    expect(screen.queryAllByRole("link")).toEqual([]);
    expect(container.textContent).toBe("Written for Vuurtoren, 4 December.");
  });

  it("shows nothing under a text that is not news", async () => {
    const container = show("story:klaas-vaak");
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe("");
  });
});
