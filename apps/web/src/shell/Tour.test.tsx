import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { NEW_CONTENT_WORD, startTour, visible } from "./Tour.js";

// jsdom has no layout: every element gets a small box, so the tour finds its targets.
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 40, height: 20 }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const renderApp = () =>
  render(
    <App
      services={createMockServices({ latencyMs: 0 })}
      history={createMemoryHistory({ initialEntries: ["/"] })}
    />,
  );

// The walkthrough opens a story and steps through pages: slow when the whole suite runs.
vi.setConfig({ testTimeout: 40_000 });

describe("the walkthrough", () => {
  it("is not shown unless asked; once started it steps through and ends for good", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => startTour());
    const user = userEvent.setup();
    // It starts in the story (opened for it), then goes on to Today and Words.
    expect(
      await screen.findByRole("dialog", { name: /^Tap (a word|“kerk”)$/ }, { timeout: 20000 }),
    ).toBeVisible();
    expect(screen.getByText("1 of 10")).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Next" }));
    // The next step whose target is on screen (one that is not is passed over).
    expect(
      await screen.findByRole(
        "dialog",
        { name: /Word details|The sentence|Aa|Four ways|Today|Words/ },
        { timeout: 9000 },
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Skip the tour" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
  }, 20_000);

  it("stays when Esc closes the command palette over it, and ends at the next Esc", async () => {
    renderApp();
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    await screen.findByText("1 of 10", {}, { timeout: 20000 });
    const user = userEvent.setup();
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => expect(document.querySelector("[cmdk-root]")).not.toBeNull());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector("[cmdk-root]")).toBeNull());
    expect(localStorage.getItem("vuurtoren.tour")).not.toBe("done");
    await user.keyboard("{Escape}");
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
  }, 20_000);

  it("takes taps outside the bubble: the page under it never sees them", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    act(() => startTour());
    // Past the first step (it takes a tap on the word): a step that takes none.
    const first = await screen.findByRole(
      "dialog",
      { name: /^Tap (a word|“kerk”)$/ },
      { timeout: 20000 },
    );
    await userEvent.setup().click(within(first).getByRole("button", { name: "Next" }));
    const plain = await screen.findByRole(
      "dialog",
      { name: /Word details|The sentence|Aa|Four ways|Today/ },
      { timeout: 9000 },
    );
    const name = document.getElementById("tour-title")?.textContent ?? "";
    const seen = vi.fn();
    document.addEventListener("click", seen);
    document.addEventListener("pointerdown", seen);
    try {
      const scrims = screen.getAllByTestId("tour-scrim");
      // A step that asks for no tap: one scrim over the whole screen.
      expect(scrims).toHaveLength(1);
      const user = userEvent.setup();
      await user.click(scrims[0]!);
      expect(seen).not.toHaveBeenCalled();
      expect(plain).toBeVisible();
      // The bubble's own buttons still work.
      await user.click(within(plain).getByRole("button", { name: "Next" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
    } finally {
      document.removeEventListener("click", seen);
      document.removeEventListener("pointerdown", seen);
    }
  });

  it("opens the current story for the reader steps when started elsewhere; focus follows the step", async () => {
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findByRole("heading", { level: 1, name: "Grammar" });
    act(() => startTour());
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//), {
      timeout: 5000,
    });
    const tap = await screen.findByRole(
      "group",
      { name: /^Tap (a word|“kerk”)$/ },
      { timeout: 20000 },
    );
    await waitFor(() => expect(tap).toHaveFocus());
    expect(screen.getByText("1 of 10")).toBeInTheDocument();
  }, 20_000);

  it("waits for a story that loads slowly, then starts on its first step", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const services = createMockServices({ latencyMs: 0 });
    const getReading = services.getReading.bind(services);
    let loaded = () => {};
    const slow = new Promise<void>((done) => (loaded = done));
    const asked = vi
      .spyOn(services, "getReading")
      .mockImplementation((id) => slow.then(() => getReading(id)));
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    await waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: 9000 });
    // A step without its target is passed over after 3 s. The story's are not missing yet.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByRole("dialog")).toBeNull();
    loaded();
    await screen.findByRole("dialog", {}, { timeout: 9000 });
    expect(screen.getByText("1 of 10")).toBeInTheDocument();
    expect(history.location.pathname).toMatch(/^\/read\//);
  }, 30_000);

  it("goes through the reader to Today and Words and ends on Practice; Read is the mode again", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={createMockServices({ latencyMs: 0, native: true })} history={history} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    act(() => startTour());
    const user = userEvent.setup();
    await screen.findByRole("dialog", {}, { timeout: 9000 });
    // Next until the last step (the reader steps open the current story on the way).
    let story = "";
    const titles: string[] = [];
    for (let i = 0; i < 10 && !screen.queryByRole("dialog", { name: "Words" }); i++) {
      const step = await screen.findByRole("dialog", {}, { timeout: 9000 });
      if (!story && history.location.pathname.startsWith("/read/"))
        story = history.location.pathname;
      titles.push(document.getElementById("tour-title")?.textContent ?? "");
      if (document.getElementById("tour-title")?.textContent === "Side by side")
        expect(step).toHaveTextContent("The English sentence is under the Dutch sentence.");
      await user.click(within(step).getByRole("button", { name: "Next" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull(), { timeout: 9000 });
    }
    expect(titles).toContain("Side by side");
    expect(titles).not.toContain("Cloze");
    expect(story).toMatch(/^\/read\//);
    const words = await screen.findByRole("dialog", { name: "Words" }, { timeout: 9000 });
    expect(history.location.pathname).toBe("/words");
    expect(words).toHaveTextContent(/and your approximate level below them/);
    await user.click(within(words).getByRole("button", { name: "Next" }));
    const practice = await screen.findByRole("dialog", { name: "Practice" }, { timeout: 9000 });
    expect(practice).toHaveTextContent(
      "A short lesson every day with the words you read or study. It starts after you study a few words.",
    );
    expect(history.location.pathname).toBe("/practice");
    // The last step takes the learner back to the story the tour started in.
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to the story" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(history.location.pathname).toBe(story));
  }, 60_000);
  it("step texts: the word comes from the tapped token, and the modes step counts four", async () => {
    renderApp();
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    act(() => startTour());
    const user = userEvent.setup();
    const first = await screen.findByRole("dialog", { name: /^Tap / }, { timeout: 20000 });
    // The word of the step's own target: the first new word on the page, else the first token.
    const target = visible(NEW_CONTENT_WORD) ?? document.querySelector(".k-reader .k-tok");
    const word = target?.firstChild?.textContent?.trim().toLowerCase();
    expect(word).toBeTruthy();
    expect(["de", "het", "een", "ze"]).not.toContain(word);
    expect(["NOUN", "VERB", "ADJ"]).toContain(target?.getAttribute("data-pos"));
    expect(first).toHaveTextContent(`Tap “${word}” to see the meaning.`);
    for (let i = 0; i < 6 && !screen.queryByRole("dialog", { name: "Four ways to read" }); i++) {
      const step = await screen.findByRole("dialog", {}, { timeout: 9000 });
      await user.click(within(step).getByRole("button", { name: "Next" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull(), { timeout: 9000 });
    }
    expect(await screen.findByRole("dialog", { name: "Four ways to read" })).toHaveTextContent(
      "Choose how much help you want while you read.",
    );
  }, 60_000);

  // On a computer Words redirects to /words/all, which has no phone `.due-today`.
  const wideWindow = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width: 1100px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const toWords = async (history: ReturnType<typeof createMemoryHistory>) => {
    render(<App services={createMockServices({ latencyMs: 0, native: true })} history={history} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    act(() => startTour());
    const user = userEvent.setup();
    await screen.findByRole("dialog", {}, { timeout: 9000 });
    // Next to the last reader step, then the Today step's Next opens Words.
    for (let i = 0; i < 10; i++) {
      const step = await screen.findByRole("dialog", {}, { timeout: 9000 });
      const last = document.getElementById("tour-title")?.textContent === "Today";
      await user.click(within(step).getByRole("button", { name: "Next" }));
      if (last) return;
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeNull(), { timeout: 9000 });
    }
  };

  it("the Words step finds its target on a computer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    wideWindow();
    const history = createMemoryHistory({ initialEntries: ["/"] });
    await toWords(history);
    await screen.findByRole("dialog", { name: "Words" }, { timeout: 9000 });
    expect(history.location.pathname).toBe("/words/all");
    // "Review" leaves the screens: the cards are Today's, and Anki's when it holds them.
    const step = screen.getByRole("dialog", { name: "Words" });
    expect(step).toHaveTextContent(
      "Here you can find word flashcards to study, and your approximate level below them.",
    );
    expect(step).not.toHaveTextContent(/Review/);
    // The spot is on the computer's due box, not passed over: still Words after 4 s.
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(screen.getByRole("dialog", { name: "Words" })).toBeVisible();
  }, 60_000);

  it("a step whose target never comes moves on after its route opened", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    wideWindow();
    // Nothing on the Words screen has a box: its target never shows.
    const box = DOMRect.fromRect({ x: 10, y: 10, width: 40, height: 20 });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.closest(".wd-a, .words-home, .due-today")
        ? DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })
        : box;
    });
    const history = createMemoryHistory({ initialEntries: ["/"] });
    await toWords(history);
    // The target never comes: after the 11 ticks (about 3 s) the tour goes on.
    await act(() => vi.advanceTimersByTimeAsync(3000));
    await screen.findByRole("dialog", { name: "Practice" }, { timeout: 9000 });
    expect(history.location.pathname).toBe("/practice");
  }, 60_000);

  it("does not count the tour's own tap on a word as the learner's lookup (R8-17)", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const recorded = vi.spyOn(services, "recordLookup");
    render(<App services={services} history={createMemoryHistory({ initialEntries: ["/"] })} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    act(() => startTour());
    const user = userEvent.setup();
    const first = await screen.findByRole(
      "dialog",
      { name: /^Tap (a word|“kerk”)$/ },
      { timeout: 20000 },
    );
    // The page's word plan comes in a moment after its words are on screen.
    await new Promise((r) => setTimeout(r, 1500));
    // The tour takes the first new word, which may be on another page. Leave it the first word
    // of this page (it has a lookup key).
    document.querySelectorAll(".k-reader .k-tok[data-label]").forEach((el) => {
      if (el.getAttribute("data-label") !== "known") el.removeAttribute("data-label");
    });
    await user.click(within(first).getByRole("button", { name: "Next" }));
    // The tour opened the word's card itself.
    expect(
      await screen.findByRole("dialog", { name: "Word details" }, { timeout: 9000 }),
    ).toBeVisible();
    await waitFor(() =>
      expect(document.querySelector('.shell[data-inspector="open"]')).not.toBeNull(),
    );
    expect(recorded).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Skip the tour" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The learner's own tap afterwards still records.
    await user.click(document.querySelector<HTMLElement>('.k-reader .k-tok[data-i="1"]')!);
    await waitFor(() => expect(recorded).toHaveBeenCalledTimes(1));
  }, 30_000);
});

describe("the word the tour taps first", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const word = (label: string, extra = "") =>
    `<span class="k-tok" data-label="${label}" data-pos="NOUN" ${extra}>${label}${extra}</span>`;
  const first = (html: string) => {
    document.body.innerHTML = `<div class="k-reader">${html}</div>`;
    return visible(NEW_CONTENT_WORD)?.textContent;
  };

  it("prefers an introduce word over an earlier new or gloss word", () => {
    expect(first(word("gloss") + word("new") + word("introduce"))).toBe("introduce");
  });
  it("prefers a new word that is not probable over an earlier probable one and a gloss word", () => {
    expect(first(word("gloss") + word("new", "data-probable") + word("new"))).toBe("new");
  });
  it("takes a gloss word only when nothing is underlined", () => {
    expect(first(word("new", "data-probable") + word("gloss"))).toBe("gloss");
  });
});
