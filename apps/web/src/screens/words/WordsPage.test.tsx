/** The new page Words, at /words?next=1. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { reportDegraded, resetDegraded } from "../../services/degraded.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

const platform = vi.hoisted(() => ({ kind: undefined as "android" | undefined }));
vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return {
    ...real,
    currentDevice: () => {
      const device = real.currentDevice();
      return platform.kind ? { ...device, kind: platform.kind } : device;
    },
  };
});

afterEach(() => {
  platform.kind = undefined;
  resetDegraded();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function setup(url: string, patch: Partial<AppServices> = {}, native = true) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, native }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

describe("the old page, before it goes", () => {
  it("W14: the ring says how many words are left to the next band", async () => {
    setup("/words");
    expect(await screen.findByRole("link", { name: /^Your level/ })).toHaveTextContent(
      /[\d,]+ to (A2|B1|B2)/,
    );
  });
});

describe("the old desk, before it goes", () => {
  it("W22: From your texts says how many new words there are to sort, with Sort", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("min-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
    }));
    setup("/words/all?layout=list&group=level");
    expect(await screen.findByText(/new words? to sort$/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Sort →" })).toBeVisible();
  });
});

const PAGE = "/words?next=1";
const goal = { stop: "A2" as const, label: "Words for A2", have: 1202, need: 1600, parts: [] };
const overview = (due: number, fresh: number) => async () => ({ native: true, due, fresh });
const cards = (n: number) => Array.from({ length: n }, (_, i) => ({ total: 1, name: `${i}` }));
/** A row of the page by the name a screen reader says. */
const row = (name: RegExp) => screen.findByRole("link", { name });

describe("Words, the new page", () => {
  it("has the goal, Review and Sort in their order", async () => {
    setup(PAGE, {
      wordsGoal: async () => goal,
      reviewOverview: overview(22, 10),
      wordsToDecide: (async () => new Array(30).fill({})) as AppServices["wordsToDecide"],
      savedWaiting: async () => ({ waiting: 32, aDay: 7 }),
    });
    expect(await row(/Words for A2 1,202 of 1,600 30 met while reading/)).toBeVisible();
    expect(await row(/^Review 22 cards and 10 new words$/)).toHaveAttribute(
      "href",
      "/review?from=words",
    );
    expect(await row(/^Sort new words [\d,]+ new words? to sort$/)).toBeVisible();
    expect(
      await screen.findByText(
        "32 saved words wait for a lesson. Your lessons take 7 a day, the newest first.",
      ),
    ).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(document.body).not.toHaveTextContent("·");
  });

  it("the goal opens Progress", async () => {
    const { history, user } = setup(PAGE);
    await user.click(await row(/^Words for /));
    await waitFor(() => expect(history.location.pathname).toBe("/progress"));
  });

  it("the number on Sort is the number of its cards", async () => {
    const { services } = setup(PAGE);
    const { toSort } = await import("./wordPiles.js");
    const { count } = (await toSort(services))!;
    const said = `${count.toLocaleString("en")} new words to sort`;
    expect(await row(new RegExp(`^Sort new words ${said}$`))).toBeVisible();
  });

  it("one card, one new word, one saved word", async () => {
    setup(PAGE, {
      reviewOverview: overview(1, 1),
      savedWaiting: async () => ({ waiting: 1, aDay: 7 }),
    });
    expect(await row(/^Review 1 card and 1 new word$/)).toBeVisible();
    expect(
      await screen.findByText(
        "1 saved word waits for a lesson. Your lessons take 7 a day, the newest first.",
      ),
    ).toBeVisible();
  });

  it("rows with nothing keep their places, and the met line is left out", async () => {
    setup(PAGE, {
      reviewOverview: overview(0, 0),
      wordsGoal: async () => goal,
      wordsToDecide: async () => [],
      keptForLearning: async () => [],
      words: (async (o: { keys?: string[] } = {}) =>
        (o.keys ?? ["huis"]).map((key) => ({ key, state: "known" }))) as AppServices["words"],
    });
    expect(await row(/^Review No cards are due now\.$/)).toBeVisible();
    expect(await row(/^Sort new words All new words are sorted\.$/)).toBeVisible();
    expect(screen.queryByText(/met while reading/)).toBeNull();
    expect(screen.queryByText(/wait for a lesson|waits for a lesson/)).toBeNull();
  });

  it("with Anki no goal, no Review, no Sort", async () => {
    setup(PAGE, { savedWaiting: async () => ({ waiting: 3, aDay: 7 }) }, false);
    expect(
      await screen.findByText("You study your cards in Anki. Words you add go to your Anki deck."),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: /^(Review|Sort new words|Words for)/ })).toBeNull();
    expect(screen.queryByText(/wait for a lesson/)).toBeNull();
  });

  it("nothing about either before the profile is read", async () => {
    setup(PAGE, { reviewOverview: () => new Promise(() => {}) });
    expect(await screen.findByRole("heading", { level: 1, name: "Words" })).toBeVisible();
    expect(screen.queryByText(/Anki|Review|Sort new words|Words for|saved word/)).toBeNull();
    // Their places are there from the start.
    expect(document.querySelectorAll(".wp-rows li")).toHaveLength(2);
  });

  it("a service that fails leaves the rest of the page", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("no");
    };
    setup(PAGE, { wordsGoal: fail, savedWaiting: fail, reviewOverview: overview(2, 0) });
    expect(await row(/^Review 2 cards$/)).toBeVisible();
    expect(await row(/^Sort new words$/)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Levels" })).toBeVisible();
  });

  it("on a phone the levels stand under Check your level, over the list, closed", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    setup(PAGE);
    const fold = await screen.findByRole("button", { name: /^Levels/ }, { timeout: 8000 });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    const check = await row(/^Check your level/);
    const menu = await screen.findByRole("button", { name: "Menu of the word list" });
    expect(check.compareDocumentPosition(fold)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(fold.compareDocumentPosition(menu)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("no words has one button", async () => {
    setup(PAGE, { words: async () => [], wordsToDecide: async () => [] });
    expect(
      await screen.findByText(
        "You have no words yet. A word appears here when you tap it in a text or practice it in a lesson.",
      ),
    ).toBeVisible();
    const main = within(screen.getByRole("main"));
    expect(main.getAllByRole("link").map((l) => l.textContent)).toEqual(["Check your level"]);
    expect(main.queryByRole("button")).toBeNull();
    expect(main.queryByRole("heading", { level: 2 })).toBeNull();
  });

  it("W69: says when sync stopped, under the head, with the way to Your devices", async () => {
    act(() =>
      reportDegraded(
        "sync",
        "Sync stopped at 10:42. What you do is saved on this phone.",
        undefined,
        1,
        { stopped: true },
      ),
    );
    const { history, user } = setup(PAGE);
    const main = within(await screen.findByRole("main"));
    expect(await main.findByText(/^Sync stopped at 10:42\./)).toBeVisible();
    // The page's own line only, not the shell's above it.
    expect(document.querySelector(".sync-stopped-line")).toBeNull();
    expect(document.querySelector(".main")).toHaveAttribute("data-bare");
    await user.click(screen.getByRole("button", { name: "Open Your devices" }));
    await waitFor(() => expect(history.location.pathname).toBe("/settings"));
  });

  it("a phone with its own cards beside a computer with Anki says where they are", async () => {
    platform.kind = "android";
    setup(
      PAGE,
      {
        ankiStatus: async () => ({ connected: false, state: "not-running" }),
        nativeDecks: (async () => cards(1)) as unknown as AppServices["nativeDecks"],
      },
      false,
    );
    expect(await screen.findByText(/^Your words are in Anki on your computer\./)).toHaveTextContent(
      "Your words are in Anki on your computer. The words you saved on this phone are kept, and you see them again if you move your Anki words to Vuurtoren. On your computer, open Settings → Your words and press Move from Anki to Vuurtoren.",
    );
    expect(screen.queryByText(/You study your cards in Anki/)).toBeNull();
  });

  const onPhone = async (state: "not-running" | "connected", deck: string) => {
    platform.kind = "android";
    const asked = vi.fn(async () => ({ connected: state === "connected", state }));
    setup(
      PAGE,
      {
        ankiStatus: asked as unknown as AppServices["ankiStatus"],
        nativeDecks: (async () => [
          { total: 500, name: deck },
        ]) as unknown as AppServices["nativeDecks"],
      },
      false,
    );
    await screen.findByText(/^You study your cards in Anki/, {}, { timeout: 8000 });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(screen.queryByText(/^Your words are in Anki on your computer/)).toBeNull();
  };

  it("text 32 is not said to a person who saved no word: the starter words are not saved", async () => {
    await onPhone("not-running", "Vuurtoren · Woorden 1–500");
  });

  it("text 32 is not said while the phone reaches Anki", async () => {
    await onPhone("connected", "Reading");
  });

  it("Review's number counts the cards that wait for another try", async () => {
    setup(PAGE, {
      reviewOverview: async () => ({ native: true, due: 2, fresh: 0, waiting: 3 }),
    });
    expect(await row(/^Review 5 cards$/)).toBeVisible();
  });
});
