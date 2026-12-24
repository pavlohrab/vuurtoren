import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

// A computer window with room for the Inbox.
beforeEach(() => {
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
});
afterEach(() => vi.unstubAllGlobals());

function setup(url: string) {
  const services = createMockServices({ latencyMs: 0 });
  const markKnown = vi.spyOn(services, "markKnown");
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, markKnown, history, user: userEvent.setup() };
}

describe("Words on a computer: the Inbox", () => {
  it("has folders on the left, the folder's words in the middle and the chosen word on the right", async () => {
    const { user, history } = setup("/words/all?layout=list&state=decide");
    const rail = await screen.findByRole("navigation", { name: "Your words" });
    expect(within(rail).getByRole("button", { name: /Met while reading/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Met while reading" }),
    ).toBeVisible();
    const pane = screen.getByRole("complementary", { name: "The chosen word" });
    expect(await within(pane).findByRole("button", { name: /Add to my words/ })).toBeVisible();
    // Another folder: Known.
    await user.click(within(rail).getByRole("button", { name: /^Known/ }));
    await waitFor(() => expect(String(history.location.search)).toContain("state=known"));
    expect(await screen.findByRole("heading", { level: 1, name: "Known" })).toBeVisible();
  });

  it("a word that has a card says so on its card", async () => {
    const { user } = setup("/words/all?layout=list&state=known");
    const pane = await screen.findByRole("complementary", { name: "The chosen word" });
    // Click once the pane has finished loading its word (the reviews block is the last to
    // arrive): a click while it still re-renders can land on a node that is replaced.
    await waitFor(() => expect(pane.querySelector(".wd-review")).not.toBeEmptyDOMElement());
    await user.click(within(pane).getByRole("button", { name: "Open word details" }));
    expect(await within(pane).findByText("In your words · known")).toBeVisible();
  });

  it("All stays in the Inbox when it came from a link with only a state", async () => {
    const { user, history } = setup("/words/all?state=learning");
    const rail = await screen.findByRole("navigation", { name: "Your words" });
    await user.click(within(rail).getByRole("button", { name: /^All/ }));
    await waitFor(() => expect(String(history.location.search)).not.toContain("state="));
    expect(screen.getByRole("navigation", { name: "Your words" })).toBeVisible();
    expect(await screen.findByRole("heading", { level: 1, name: "All words" })).toBeVisible();
  });

  it("I know it marks a new word known, and the next one opens", async () => {
    const { user, markKnown, history, services } = setup("/words/all?layout=list&state=decide");
    // Your own cards: marking known can be undone.
    markKnown.mockResolvedValue({ undo: { cards: [] } });
    services.undoKnown = vi.fn(async () => {});
    const pane = await screen.findByRole("complementary", { name: "The chosen word" });
    const list = await screen.findByRole("list", { name: "Met while reading" });
    const [first, second] = within(list).getAllByRole("button", { name: /^Open / });
    const firstKey = first!.getAttribute("aria-label")!.replace("Open ", "");
    await user.click(await within(pane).findByRole("button", { name: /^I know it/ }));
    await waitFor(() =>
      expect(markKnown).toHaveBeenCalledWith(expect.objectContaining({ key: firstKey }), undefined),
    );
    // No Leave: nothing in the app ignores a word.
    expect(within(pane).queryByRole("button", { name: /^Leave/ })).toBeNull();
    const secondKey = second!.getAttribute("aria-label")!.replace("Open ", "");
    await waitFor(() => expect(String(history.location.search)).toContain(`word=${secondKey}`));
    // The list moved on, so Undo is on the toast (with your own cards): the word is taken back.
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(services.undoKnown).toHaveBeenCalledWith({ cards: [] }));
    expect(await screen.findByText("Not marked as known anymore")).toBeInTheDocument();
  });

  it("a ticked word gets the dark bar: Add, I know them, Clear", async () => {
    const { user } = setup("/words/all?layout=list");
    const list = await screen.findByRole("list", { name: "All words" });
    const boxes = await within(list).findAllByRole("checkbox");
    await user.click(boxes[0]!);
    const bar = screen.getByRole("region", { name: "Selected words" });
    expect(bar).toHaveTextContent("1 selected");
    for (const name of [/Add to/, "I know them", "Clear"])
      expect(within(bar).getByRole("button", { name })).toBeVisible();
    await user.click(within(bar).getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Selected words" })).toBeNull();
  });
});

describe("Words on a computer: the counts of the folders", () => {
  it("each folder says how many words it holds", async () => {
    const { services } = setup("/words/all?layout=list");
    const rail = await screen.findByRole("navigation", { name: "Your words" });
    const count = async (state?: string) =>
      (await services.words({ limit: 100_000, ...(state ? { state: state as never } : {}) }))
        .length;
    const met = (await services.wordsToDecide({ countOnly: true })).length;
    const folder = (name: RegExp) => within(rail).getByRole("button", { name });
    await waitFor(() => expect(folder(/^Met while reading/)).toHaveTextContent(String(met)));
    const fresh = (await count("unknown")) + (await count("seen"));
    expect(folder(/^New/)).toHaveTextContent(new RegExp(`^New${fresh}$`));
    expect(folder(/^Known/)).toHaveTextContent(new RegExp(`^Known${await count("known")}$`));
    expect(folder(/^All/)).toHaveTextContent(new RegExp(`^All${await count()}$`));
  });
});

describe("Words on a computer: what the phone drops stays", () => {
  it("the cards have their own page, and Find a word opens the list", async () => {
    const { user, history } = setup("/words/sort");
    expect(await screen.findByRole("heading", { name: "Sort new words" })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Find a word" }));
    await waitFor(() => expect(String(history.location.search)).toContain("layout=list"));
    expect(await screen.findByRole("navigation", { name: "Your words" })).toBeVisible();
  });

  it("the level ring has no met-while-reading line", async () => {
    setup("/words/all?layout=list");
    const ring = await screen.findByRole("link", { name: /^Your level/ });
    await waitFor(() => expect(ring).toHaveTextContent(/of [\d,]+ words/));
    expect(ring).not.toHaveTextContent(/met while reading/);
  });
});

describe("Words on a computer while the mode is still loading", () => {
  it("says nothing about Anki or cards until the profile has loaded", async () => {
    const services = {
      ...createMockServices({ latencyMs: 0, native: true }),
      reviewOverview: () => new Promise<never>(() => {}),
    };
    const history = createMemoryHistory({
      initialEntries: ["/words/all?layout=list&state=decide"],
    });
    render(<App services={services} history={history} />);
    await screen.findByRole("navigation", { name: "Your words" });
    expect(screen.queryByText(/You study your cards in Anki/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Start" })).toBeNull();
  });
});

describe("Words on a computer: a studied word's pane", () => {
  it("shows the reviews as squares, the next review and the days (W68)", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const history = createMemoryHistory({
      initialEntries: ["/words/all?layout=list&state=learning"],
    });
    render(<App services={services} history={history} />);
    const pane = await screen.findByRole("complementary", { name: "The chosen word" });
    expect(await within(pane).findByLabelText("3 reviews")).toBeVisible();
    expect(pane.querySelectorAll(".wd-squares [data-tone]")).toHaveLength(3);
    await waitFor(() =>
      expect(pane).toHaveTextContent(/Next review (today|tomorrow|in \d+ days)\./),
    );
    expect(pane).toHaveTextContent(/Learning for \d+ days?\./);
  });

  it("counts the days from the first answer, not from the latest", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const history = createMemoryHistory({
      initialEntries: ["/words/all?layout=list&state=learning"],
    });
    render(<App services={services} history={history} />);
    const pane = await screen.findByRole("complementary", { name: "The chosen word" });
    // The demo's answers are 2, 6 and 9 days old, newest first.
    await waitFor(() => expect(pane).toHaveTextContent("Learning for 9 days."));
  });
});

describe("Words on a computer: the keys and the pane, before they change", () => {
  /** The pane once its word is there. */
  const decided = async () => {
    const pane = await screen.findByRole("complementary", { name: "The chosen word" });
    await within(pane).findByRole("button", { name: /^I know it/ });
    const list = await screen.findByRole("list", { name: "Met while reading" });
    const keys = within(list)
      .getAllByRole("button", { name: /^Open / })
      .map((b) => b.getAttribute("aria-label")!.replace("Open ", ""));
    const first = within(list).getAllByRole("button", { name: /^Open / })[0]!;
    return { pane, list, keys, first };
  };

  it("W30: / goes to the search, and is a letter in it", async () => {
    const { user } = setup("/words/all?layout=list&state=decide");
    const { first } = await decided();
    first.focus();
    await user.keyboard("/");
    const field = screen.getByRole("searchbox", { name: "Search" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("");
    await user.keyboard("/");
    expect(field).toHaveValue("/");
  });

  it("W61: the arrows move the chosen word", async () => {
    const { user, history } = setup("/words/all?layout=list&state=decide");
    const { first, keys } = await decided();
    first.focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(String(history.location.search)).toContain(`word=${keys[1]}`));
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(String(history.location.search)).toContain(`word=${keys[0]}`));
  });

  it("W62: A adds and K is I know it, not in the search", async () => {
    const { user, services, markKnown } = setup("/words/all?layout=list&state=decide");
    const add = vi.spyOn(services, "addToAnki");
    const { first, keys } = await decided();
    await user.type(screen.getByRole("searchbox", { name: "Search" }), "ak{Backspace}{Backspace}");
    expect(add).not.toHaveBeenCalled();
    expect(markKnown).not.toHaveBeenCalled();
    first.focus();
    await user.keyboard("a");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]![0].key).toBe(keys[0]);
  });

  it("W62: K marks the chosen word known", async () => {
    const { user, markKnown } = setup("/words/all?layout=list&state=decide");
    const { first, keys } = await decided();
    first.focus();
    await user.keyboard("k");
    await waitFor(() => expect(markKnown).toHaveBeenCalledTimes(1));
    expect(markKnown.mock.calls[0]![0].key).toBe(keys[0]);
  });

  it("W65: I know them has one Undo for all of them", async () => {
    const { user, markKnown, services } = setup("/words/all?layout=list&state=decide");
    markKnown.mockImplementation(async (e) => ({ undo: { cards: [], word: e.key } }) as never);
    services.undoKnown = vi.fn(async () => {});
    const { list } = await decided();
    const boxes = within(list).getAllByRole("checkbox");
    await user.click(boxes[0]!);
    await user.click(boxes[1]!);
    await user.click(screen.getByRole("button", { name: "I know them" }));
    expect(await screen.findByText("2 words known")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(services.undoKnown).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Not marked as known anymore")).toBeInTheDocument();
  });

  it("W66: Back leads from the full card to the pane", async () => {
    const { user } = setup("/words/all?layout=list&state=decide");
    const { pane } = await decided();
    await user.click(within(pane).getByRole("button", { name: "Open word details" }));
    await user.click(await within(pane).findByRole("button", { name: "Back" }));
    expect(await within(pane).findByRole("button", { name: "Open word details" })).toBeVisible();
  });
});
