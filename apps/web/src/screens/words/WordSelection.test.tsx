/** Selecting words and the bar of the chosen ones: the old list first, then /words?next=1. */
import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

const slow = { timeout: 8000 };
/** jsdom lays nothing out, and the list draws only the rows in sight. */
const laidOut = [
  [Element.prototype, "clientHeight", 800],
  [Element.prototype, "clientWidth", 400],
  [HTMLElement.prototype, "offsetHeight", 60],
  [HTMLElement.prototype, "offsetWidth", 400],
] as const;
let real: (PropertyDescriptor | undefined)[] = [];
beforeEach(() => {
  real = laidOut.map(([on, name, size]) => {
    const was = Object.getOwnPropertyDescriptor(on, name);
    Object.defineProperty(on, name, { configurable: true, get: () => size });
    return was;
  });
});
afterEach(() => {
  laidOut.forEach(([on, name], i) => Object.defineProperty(on, name, real[i]!));
  localStorage.clear();
  vi.unstubAllGlobals();
});

const entry = (key: string) => ({
  key,
  lemma: key,
  state: "learning" as const,
  anki: { status: key === "brug" ? "learning" : "absent", noteIds: [] as number[] },
});
/** Four words: "brug" has a card, and adding "fiets" fails. */
function four(keys = ["brug", "fiets", "huis", "tuin"]) {
  const all = () =>
    keys.map((key) => ({
      key,
      state: "learning" as const,
      pKnown: 0,
      source: "app" as const,
      decks: [],
      lookups: 0,
      noteIds: [1],
      gloss: `the ${key}`,
    }));
  const patch: Partial<AppServices> = {
    words: (async (o: { keys?: string[]; state?: string; query?: string } = {}) =>
      all()
        .filter((w) => !o.keys || o.keys.includes(w.key))
        .filter((w) => !o.state || w.state === o.state)
        .filter((w) => !o.query || w.key.includes(o.query))) as AppServices["words"],
    wordsToDecide: (async () => []) as never,
    dueWords: async () => [],
    nextReviews: async () => ({}),
    starterLevels: async () => ({ held: [], available: [] }) as never,
    wordRungs: async () => [],
    inspectWord: (async (key: string) => entry(key)) as never,
    addToAnki: (async (e: { key: string }) => {
      if (e.key === "fiets") throw new Error("no");
      return { deck: "Dutch::Reading" };
    }) as never,
  };
  return patch;
}

function setup(url: string, patch: Partial<AppServices> = four(), native = true) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, native }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
/** The three parts of the toast; the old list joins the last two with a dot (204). */
const toastSays = async (join: string) => {
  expect(await screen.findAllByText("Added 2 words", {}, slow)).not.toHaveLength(0);
  const parts = ["Reading", "1 already in your words", "1 could not be added"].join(join);
  expect(screen.getAllByText(parts, { exact: false })).not.toHaveLength(0);
};

describe("the old list's bulk add, before it goes", () => {
  it("W52: one toast says added, had a card and failed", async () => {
    phone();
    const { user } = setup("/words/all?layout=search");
    await screen.findByRole("rowgroup", { name: "Words" }, slow);
    await user.click(screen.getByRole("button", { name: "List options" }));
    await user.click(screen.getByRole("checkbox", { name: "Select words" }));
    await user.click(screen.getByRole("checkbox", { name: "Select all words shown" }));
    await user.click(screen.getByRole("button", { name: "Add to my words" }));
    await toastSays(" \u00b7 ");
  });
});

describe("selecting on the new page", () => {
  const PAGE = "/words?next=1";
  const bar = () => screen.findByRole("region", { name: "Selection" }, slow);
  const row = (key: string) => screen.findByRole("checkbox", { name: new RegExp(key) }, slow);
  const start = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "Select words" }, slow));
  const menu = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole("button", { name }));
    return screen.findByRole("menu");
  };

  it("select all takes every word of the list", async () => {
    phone();
    const many = Array.from({ length: 300 }, (_, i) => `woord${i}`);
    const { user } = setup(PAGE, four(many));
    await screen.findByText("300 words", {}, slow);
    const m = await menu(user, "Menu of the word list");
    await user.click(within(m).getByRole("menuitem", { name: "Select all" }));
    expect(within(await bar()).getByRole("status")).toHaveTextContent("300 words to add");
  });

  it("chosen words stay chosen through a filter", async () => {
    phone();
    const { user } = setup(PAGE);
    await start(user);
    await user.click(await row("huis"));
    await user.click(await row("tuin"));
    expect(within(await bar()).getByRole("status")).toHaveTextContent("2 words to add");
    await user.click(screen.getByRole("button", { name: "Known" }));
    await screen.findByText("You have no known words.");
    expect(within(await bar()).getByRole("status")).toHaveTextContent("2 words to add");
  });

  it("a word that is gone after a sync is not counted", async () => {
    phone();
    const keys = ["huis", "tuin"];
    const { user } = setup(PAGE, { ...four(keys), autoSync: async () => true });
    await start(user);
    await user.click(await row("huis"));
    await user.click(await row("tuin"));
    keys.shift();
    fireEvent(window, new Event("focus"));
    await waitFor(async () =>
      expect(within(await bar()).getByRole("status")).toHaveTextContent("1 word to add"),
    );
  });

  it("W52: Add to my words says added, had a card and failed with commas", async () => {
    phone();
    const { user } = setup(PAGE);
    await screen.findByText("4 words", {}, slow);
    const m = await menu(user, "Menu of the word list");
    await user.click(within(m).getByRole("menuitem", { name: "Select all" }));
    await user.click(within(await bar()).getByRole("button", { name: "Add to my words" }));
    await toastSays(", ");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Selection" })).toBeNull());
  });

  it("W50: the list's menu has practice and talk for the chosen words, at most 8 to talk", async () => {
    phone();
    const keys = Array.from({ length: 12 }, (_, i) => `woord${i}`);
    const { user, history } = setup(PAGE, four(keys));
    await screen.findByText("12 words", {}, slow);
    let m = await menu(user, "Menu of the word list");
    expect(within(m).queryByRole("menuitem", { name: "Talk about these" })).toBeNull();
    await user.click(within(m).getByRole("menuitem", { name: "Select all" }));
    await bar();
    m = await menu(user, "Menu of the word list");
    expect(within(m).getByRole("menuitem", { name: "Practice these words" })).toBeVisible();
    await user.click(within(m).getByRole("menuitem", { name: "Talk about these" }));
    await waitFor(() => expect(history.location.pathname).toBe("/talk"));
    const words = new URLSearchParams(history.location.search).get("words")!;
    expect(words.split(",")).toHaveLength(8);
  });

  it("the bar holds the count, Cancel and Add to my words only", async () => {
    phone();
    const { user } = setup(PAGE);
    await start(user);
    const buttons = within(await bar()).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Cancel", "Add to my words"]);
  });

  it("Practice these words takes the chosen words, also in a view without any", async () => {
    phone();
    const { user, history } = setup(PAGE);
    await start(user);
    await user.click(await row("tuin"));
    await user.click(screen.getByRole("button", { name: "Known" }));
    await screen.findByText("You have no known words.");
    const m = await menu(user, "Menu of the word list");
    await user.click(within(m).getByRole("menuitem", { name: "Practice these words" }));
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
    expect(new URLSearchParams(history.location.search).get("words")).toBe("tuin");
  });

  it("Esc closes the menu first, then leaves selecting", async () => {
    phone();
    const { user } = setup(PAGE);
    await start(user);
    await menu(user, "Menu of the word list");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(await bar()).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Selection" })).toBeNull());
  });
});
