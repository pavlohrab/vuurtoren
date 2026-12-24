/** The search, the filters and the menu: of the old list before it goes, and of /words?next=1. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { COLUMNS_KEY } from "./wordsList.js";

function setup(url: string, patch: Partial<AppServices> = {}, native = true) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, native }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
const slow = { timeout: 8000 };
const searchOf = (h: ReturnType<typeof setup>["history"]) => new URLSearchParams(h.location.search);
const practiceWords = (a: HTMLElement) =>
  new URL(a.getAttribute("href")!, "http://x").searchParams.get("words")!.split(",");

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** The phone: no query for a wide window matches. */
const phone = async () => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
};

describe("the old list's tools, before it goes", () => {
  const opened = async () =>
    within(await screen.findByRole("rowgroup", { name: "Words" }, slow)).getAllByRole("button");
  const options = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: "List options" }));

  it("W7, W37: Practice these words takes the words due, and at most 30", async () => {
    await phone();
    setup("/words/all?state=due");
    const rows = await opened();
    const link = await screen.findByRole("link", { name: /^Practice these \d+ words?$/ });
    expect(practiceWords(link).length).toBe(Math.min(30, rows.length));
  });

  it("W33: the number on Filters counts the source and the level", async () => {
    await phone();
    setup("/words/all?layout=search&level=1&source=practice-again");
    expect(await screen.findByRole("button", { name: "Filters \u00b7 2" }, slow)).toBeVisible();
  });

  it("W49: the box in the table's head selects every word shown", async () => {
    await phone();
    const { user } = setup("/words/all?layout=search");
    const rows = await opened();
    await options(user);
    await user.click(screen.getByRole("checkbox", { name: "Select words" }));
    await user.click(screen.getByRole("checkbox", { name: "Select all words shown" }));
    expect(screen.getByText(`${rows.length} selected`)).toBeVisible();
  });

  it("W38: the columns are remembered", async () => {
    await phone();
    const { user } = setup("/words/all?layout=search");
    await opened();
    await options(user);
    await user.click(screen.getByRole("checkbox", { name: "Recall column" }));
    expect(JSON.parse(localStorage.getItem(COLUMNS_KEY)!)).toMatchObject({ recall: true });
  });
});

describe("the filters of the new page", () => {
  const PAGE = "/words?next=1";
  // A computer has these in other places (WordsColumns.test.tsx).
  beforeEach(async () => {
    localStorage.clear();
    await phone();
  });
  const list = () => screen.findByRole("list", { name: /./ }, slow);
  const chips = () => screen.findByRole("group", { name: "Show" }, slow);
  const count = () => screen.findByText(/^[\d,]+ words?$/, {}, slow);
  const menu = async (user: ReturnType<typeof userEvent.setup>) => {
    await count();
    await user.click(screen.getByRole("button", { name: "Menu of the word list" }));
    return screen.findByRole("menu");
  };

  it("Due only with words in Vuurtoren", async () => {
    setup(PAGE);
    expect(await within(await chips()).findByRole("button", { name: "Due" })).toBeVisible();
    const names = within(await chips())
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual([
      "All",
      "Met while reading",
      "New",
      "Learning",
      "Known",
      "Ignored",
      "Due",
    ]);
  });

  it("no Due with words in Anki", async () => {
    setup(PAGE, {}, false);
    expect(within(await chips()).queryByRole("button", { name: "Due" })).toBeNull();
  });

  it("the search is kept in the address and loses no letter", async () => {
    const { user, history } = setup(`${PAGE}&state=learning`);
    const field = await screen.findByRole("searchbox", { name: "Search your words" }, slow);
    await user.type(field, "huis");
    expect(field).toHaveValue("huis");
    await waitFor(() => expect(searchOf(history).get("q")).toContain("huis"));
    expect(searchOf(history).get("state")).toContain("learning");
    history.push("/words?next=1&q=brug");
    await waitFor(() => expect(field).toHaveValue("brug"));
  });

  it("an address of 0.4 opens the same words", async () => {
    const { history } = setup(`${PAGE}&state=unknown&level=1`);
    const c = await chips();
    expect(within(c).getByRole("button", { name: "New" })).toHaveAttribute("aria-pressed", "true");
    expect(
      await screen.findByRole("button", { name: "Remove filter Level: A1 1 to 500" }),
    ).toBeVisible();
    expect(searchOf(history).get("level")).toContain("1");
  });

  it("a chosen level shows as a chip and can be taken away", async () => {
    const { user, history } = setup(PAGE);
    const m = await menu(user);
    await user.click(within(m).getByRole("menuitemradio", { name: "A1 1 to 500" }));
    const gone = await screen.findByRole("button", { name: "Remove filter Level: A1 1 to 500" });
    await user.click(gone);
    await waitFor(() => expect(searchOf(history).get("level")).toBeNull());
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("the menu has all that the list could do", async () => {
    const { user } = setup(PAGE);
    const m = await menu(user);
    for (const name of ["Select all", "Practice these words", "Show as cards"])
      expect(within(m).getByRole("menuitem", { name })).toBeVisible();
    for (const name of ["Group by level", "Recall", "Decks"])
      expect(within(m).getByRole("menuitemcheckbox", { name })).toBeVisible();
    for (const name of ["Level", "Source"])
      expect(within(m).getByRole("group", { name })).toBeVisible();
    await user.click(within(m).getByRole("menuitemcheckbox", { name: "Recall" }));
    expect(JSON.parse(localStorage.getItem(COLUMNS_KEY)!)).toMatchObject({ recall: true });
  });

  it("W7, W37: Practice these words takes at most 30 words of the list", async () => {
    const { user, history } = setup(PAGE);
    const m = await menu(user);
    await user.click(within(m).getByRole("menuitem", { name: "Practice these words" }));
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
    const words = searchOf(history).get("words")!.split(",");
    expect(words.length).toBeGreaterThan(1);
    expect(words.length).toBeLessThanOrEqual(30);
  });

  it("W58: Show as cards opens Sort new words with this view", async () => {
    const { user, history } = setup(`${PAGE}&state=learning`);
    const m = await menu(user);
    await user.click(within(m).getByRole("menuitem", { name: "Show as cards" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words/sort"));
    expect(searchOf(history).get("pile")).toBe("learning");
  });

  it("W70: Met while reading has its line over the list", async () => {
    setup(`${PAGE}&state=decide`);
    await list();
    expect(
      await screen.findByText(
        "New words from your reading wait here. Open one to add it to your words, mark it known or leave it.",
      ),
    ).toBeVisible();
  });
});
