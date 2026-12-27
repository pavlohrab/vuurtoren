/** The search, the filters and the menu of Words. */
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

describe("the filters of Words", () => {
  const PAGE = "/words";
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
    const { user, history } = setup(`${PAGE}?state=learning`);
    const field = await screen.findByRole("searchbox", { name: "Search your words" }, slow);
    await user.type(field, "huis");
    expect(field).toHaveValue("huis");
    await waitFor(() => expect(searchOf(history).get("q")).toContain("huis"));
    expect(searchOf(history).get("state")).toContain("learning");
    history.push("/words?q=brug");
    await waitFor(() => expect(field).toHaveValue("brug"));
  });

  it("an address of 0.4 opens the same words", async () => {
    const { history } = setup(`${PAGE}?state=unknown&level=1`);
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
    const { user, history } = setup(`${PAGE}?state=learning`);
    const m = await menu(user);
    await user.click(within(m).getByRole("menuitem", { name: "Show as cards" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words/sort"));
    expect(searchOf(history).get("pile")).toBe("learning");
  });

  it("W70: Met while reading has its line over the list", async () => {
    setup(`${PAGE}?state=decide`);
    await list();
    expect(
      await screen.findByText(
        "New words from your reading wait here. Open one to add it to your words, mark it known or leave it.",
      ),
    ).toBeVisible();
  });

  it("W31: the words of a text have its title as a chip", async () => {
    setup(`${PAGE}?source=text:t-utrecht&q=gracht`);
    expect(
      await screen.findByRole("button", { name: "Remove filter From: Een dag in Utrecht" }, slow),
    ).toBeVisible();
    expect(await count()).toHaveTextContent(/^1 word$/);
  });

  it("W36: by level without the starter decks, the way to Settings", async () => {
    setup(`${PAGE}?group=level`);
    expect(
      await screen.findByRole("link", { name: /Add the common-word levels/ }, slow),
    ).toHaveAttribute("href", "/settings?section=words");
  });

  it("W39: the suggestions of an AI: add one to Anki, dismiss another", async () => {
    const from = { lang: "nl", by: "claude-code" } as const;
    const { services, user } = setup(
      PAGE,
      createMockServices({
        latencyMs: 0,
        suggestions: [
          { ...from, id: "0", key: "reis", word: "de reis", gloss: "journey" },
          {
            ...from,
            id: "1",
            key: "wind",
            word: "de wind",
            gloss: "wind",
            note: "from the weather story",
          },
        ],
      }),
      false,
    );
    await user.click(
      await screen.findByRole("button", { name: /^Suggested by AI 2 words to add$/ }, slow),
    );
    const suggested = screen.getByRole("list", { name: "Suggested words" });
    expect(within(suggested).getByText(/journey/)).toBeInTheDocument();
    // Why it is suggested stands on its own line, not against the meaning (204).
    expect(within(suggested).getByText("from the weather story").tagName).toBe("P");
    await user.click(within(suggested).getByRole("button", { name: "Dismiss de wind" }));
    await waitFor(() => expect(within(suggested).queryByText("de wind")).toBeNull());
    await user.click(
      await within(suggested).findByRole("button", { name: "Add to Anki: de reis" }),
    );
    await waitFor(async () => expect(await services.suggestedWords()).toEqual([]));
    expect((await services.inspectWord("reis")).inAnki).toBe(true);
    await waitFor(() => expect(screen.queryByRole("button", { name: /words? to add/ })).toBeNull());
  });
});
