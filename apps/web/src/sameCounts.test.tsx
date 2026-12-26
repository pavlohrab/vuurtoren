/**
 * One thing, one number: the screens that show the same count show the same value.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { levelKnown } from "@app/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";
import type { AppServices, TextListItem } from "./services/types.js";
import { minutesLeft } from "./textPages.js";
import { minutesFor } from "./screens/reader/bookMath.js";
import { loadLevels, loadStarterIndex } from "./screens/words/levelData.js";
import { bandName } from "./screens/words/levels.js";

/**
 * Today's card of the text you read, by its title. Asked for again each time: a computer draws it
 * anew when it moves onto the sheet, so an element from the time it was loading is gone.
 */
const readingCard = (name: string) => within(screen.getByRole("region", { name }));

function open(url: string, services: AppServices) {
  render(<App services={services} history={createMemoryHistory({ initialEntries: [url] })} />);
}

/** A computer window: Words is the desk with the folders. */
const wide = () => windowOf("min-width");
const phone = () => windowOf("max-width: 699px");
function windowOf(size: string) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((q: string) => ({
      matches: q.includes(size),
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

  it("Review on Words says the cards and the new words; Words has no badge", async () => {
    open("/", services());
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const words = within(nav).getByRole("link", { name: /^Words/ });
    expect(await screen.findByRole("link", { name: "Start lesson" })).toBeVisible();
    expect(words).toHaveAccessibleName("Words");
    cleanup();

    open("/words", services());
    expect(
      await screen.findByRole("link", { name: /^Review 3 cards and 2 new words$/ }),
    ).toBeVisible();
  });

  it("the view Due holds the words of the cards that Review counts", async () => {
    wide();
    const s = createMockServices({ latencyMs: 0, synced: true, native: true });
    const { due, fresh, waiting = 0 } = await s.reviewOverview();
    open("/words", s);
    const total = due + fresh + waiting;
    expect(
      await screen.findByRole("button", { name: `Due ${total}` }, { timeout: 8000 }),
    ).toBeVisible();
  });

  it("with Anki, Today has nothing that opens a review of other cards", async () => {
    open("/", createMockServices({ latencyMs: 0, synced: true }));
    // The title while the text loads; the loaded card's says that it is not started.
    await screen.findByRole("region", { name: "Continue reading" });
    await waitFor(() =>
      expect(
        readingCard("Next to read").getByRole("link", { name: /^(Continue|Start)/ }),
      ).toBeVisible(),
    );
    expect(document.querySelector('a[href^="/review"]')).toBeNull();
  });
});

describe("your level", () => {
  it("opening a word on the Words desk does not change how many words of a level you know", async () => {
    // Every level number (ring, desk list, strip) is loadLevels.
    const s = createMockServices({ latencyMs: 0, synced: true });
    const known = async () => (await loadLevels(s)).levels.map((p) => p.known);
    const before = await known();
    for (const w of await s.words({ limit: 20 })) await s.inspectWord(w.key);
    expect(await known()).toEqual(before);
  });

  it("the demo's words are as many on Check your level as by their rungs", async () => {
    const s = createMockServices({ latencyMs: 0, synced: true, native: true });
    const rungs = await s.wordRungs();
    const levels = (["A1", "A2", "B1", "B2"] as const).map((l) => levelKnown(rungs, l));
    const known = (await loadLevels(s)).levels.reduce((n, p) => n + p.known, 0);
    expect(known).toBeGreaterThan(0);
    expect(levels.reduce((a, b) => a + b)).toBe(known);
  });

  it("the phone's level chips name each level as the computer's level list does", async () => {
    const index = await loadStarterIndex();
    const last = index.levels.at(-1)!;
    phone();
    open("/words/sort", createMockServices({ latencyMs: 0, synced: true }));
    expect(await screen.findByRole("radio", { name: bandName(index, last.level) })).toBeVisible();
  });
});

describe("how far you are in a text", () => {
  // 18 plan pages of 100 words, the second one open. The book reader shows screens, not plan
  // pages, so Read says what both share: the minutes left.
  const book: TextListItem = {
    id: "b",
    title: "Het boek",
    lang: "nl",
    sourceKind: "paste",
    createdAt: 0,
    wordCount: 1800,
    analyzed: true,
    lastSegment: 1,
    coverage: 0.9,
    newTypes: 3,
    pages: 18,
  };

  it("Read's card and the text in Your texts say the same minutes left, no plan page", async () => {
    localStorage.setItem("vuurtoren-last-text", "b");
    // Your texts as a grid: each text says where it stands.
    localStorage.setItem("vuurtoren.library.view", "all");
    const s = createMockServices({ latencyMs: 0, synced: true });
    open("/", { ...s, listTexts: async () => [book] });
    await screen.findByRole("region", { name: "Continue reading" });
    await waitFor(() =>
      expect(readingCard("Continue reading").getByText(/17 minutes left/)).toBeVisible(),
    );
    expect(screen.queryByText(/Page \d+ of 18/)).toBeNull();
    cleanup();
    open("/library", { ...s, listTexts: async () => [book] });
    const yours = await screen.findByRole("heading", { level: 2, name: "Your texts" });
    const shelf = yours.closest("section")!;
    expect(
      await within(shelf as HTMLElement).findByText("17 minutes left, 90% known"),
    ).toBeVisible();
    expect(screen.queryByText(/Page \d+ of 18/)).toBeNull();
  });

  it("counts the minutes left as the book reader does: the words still to read at your speed", () => {
    expect(minutesLeft(book, 100)).toBe(minutesFor(1700, 100));
    expect(minutesLeft({ ...book, lastSegment: 0 }, 100)).toBe(minutesFor(1800, 100));
  });
});
