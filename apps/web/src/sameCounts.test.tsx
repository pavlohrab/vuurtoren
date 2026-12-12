/**
 * One thing, one number: the screens that show the same count show the same value.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";
import type { AppServices } from "./services/types.js";

function open(url: string, services: AppServices) {
  render(<App services={services} history={createMemoryHistory({ initialEntries: [url] })} />);
}

/** A computer window: Words is the desk with the folders. */
function wide() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((q: string) => ({
      matches: q.includes("min-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("today's cards", () => {
  // 2 to repeat, 2 new, 1 to retry: 5 cards in the review.
  const services = () => {
    const s = createMockServices({ latencyMs: 0, synced: true, native: true });
    return {
      ...s,
      reviewOverview: async () => ({ native: true, due: 2, fresh: 2, waiting: 1 }),
    } as AppServices;
  };

  it("the Words badge, Read's tile, Words on a phone and the Words desk say the same number", async () => {
    open("/", services());
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const words = await within(nav).findByRole("link", { name: /^Words/ });
    expect(await within(words).findByLabelText("5 cards due")).toBeVisible();
    expect(await screen.findByRole("link", { name: "5 cards today" })).toBeVisible();
    cleanup();

    open("/words", services());
    expect(await screen.findByText("5 cards")).toBeVisible();
    cleanup();

    wide();
    open("/words/all?layout=list", services());
    const rail = await screen.findByRole("navigation", { name: "Your words" });
    const today = await within(rail).findByRole("region", { name: "Due today" });
    expect(await within(today).findByText("5")).toBeVisible();
  });

  it("the Due folder holds the words of the cards Due today counts", async () => {
    wide();
    const s = createMockServices({ latencyMs: 0, synced: true, native: true });
    const { due, fresh, waiting = 0 } = await s.reviewOverview();
    open("/words/all?layout=list", s);
    const rail = await screen.findByRole("navigation", { name: "Your words" });
    const folder = await within(rail).findByRole("button", { name: /^Due/ });
    expect(await within(folder).findByText(String(due + fresh + waiting))).toBeVisible();
  });

  it("with Anki, Read has no cards tile that opens a review of other cards", async () => {
    open("/", createMockServices({ latencyMs: 0, synced: true }));
    const today = await screen.findByRole("group", { name: "Today" });
    expect(await within(today).findByRole("link", { name: /exercise|Practice/ })).toBeVisible();
    expect(within(today).queryByRole("link", { name: /cards? today/i })).toBeNull();
    expect(document.querySelector('a[href^="/review"]')).toBeNull();
  });
});
