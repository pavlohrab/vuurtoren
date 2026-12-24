import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { closeTopmost } from "./backStack.js";
import { layout } from "./testLayout.js";
import { createMockServices } from "../services/mock.js";
import { NEW_CONTENT_WORD, startTour, visible, waitForTour } from "./Tour.js";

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
    expect(screen.getByText("1 of 5")).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Next" }));
    // The next step whose target is on screen (one that is not is passed over).
    expect(
      await screen.findByRole(
        "dialog",
        { name: /Word details|The sentence|Aa|Four ways/ },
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
    await screen.findByText("1 of 5", {}, { timeout: 20000 });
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
      { name: /Word details|The sentence|Aa|Four ways/ },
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
    expect(screen.getByText("1 of 5")).toBeInTheDocument();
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
    expect(screen.getByText("1 of 5")).toBeInTheDocument();
    expect(history.location.pathname).toMatch(/^\/read\//);
  }, 30_000);

  it("has the five reader steps and ends in the text with the card closed", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    const user = userEvent.setup();
    const titles: string[] = [];
    let story = "";
    for (let n = 1; n <= 5; n++) {
      await screen.findByText(`${n} of 5`, {}, { timeout: 20000 });
      story ||= history.location.pathname;
      titles.push(document.getElementById("tour-title")?.textContent ?? "");
      const step = document.querySelector<HTMLElement>(".tour-card")!;
      await user.click(within(step).getByRole("button", { name: n === 5 ? "Done" : "Next" }));
    }
    expect(titles.slice(1)).toEqual([
      "Word details",
      "The sentence and its grammar",
      "Aa: how the page looks",
      "Four ways to read",
    ]);
    await waitFor(() => expect(document.querySelector(".tour-card")).toBeNull());
    expect(history.location.pathname).toBe(story);
    expect(document.querySelector('.shell[data-inspector="open"]')).toBeNull();
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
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

describe("the tour after the first visit", () => {
  const app = async () => {
    const services = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    const id = (await services.listTexts())[0]!.id;
    const open = () => act(() => history.push(`/read/${id}`));
    return { history, open };
  };
  const later = () => act(() => new Promise<void>((r) => setTimeout(r, 1200)));

  it("waits on Today, and starts in the first text that is opened", async () => {
    const { history, open } = await app();
    act(() => waitForTour());
    await later();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.location.pathname).toBe("/");
    open();
    await screen.findByText("1 of 5", {}, { timeout: 20000 });
  }, 30_000);

  it("starts after the app was closed; a stored old tour does not cover Today", async () => {
    localStorage.setItem("vuurtoren.tour", "pending");
    const { history, open } = await app();
    await later();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.location.pathname).toBe("/");
    open();
    await screen.findByText("1 of 5", {}, { timeout: 20000 });
  }, 30_000);

  it("is not shown again to a person who saw or skipped it", async () => {
    localStorage.setItem("vuurtoren.tour", "done");
    const { open } = await app();
    act(() => waitForTour());
    open();
    await screen.findByRole("button", { name: "Reading settings" }, { timeout: 20000 });
    await later();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
  }, 30_000);
});

describe("ways out of the tour", () => {
  const start = async (services = createMockServices({ latencyMs: 0 })) => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    return history;
  };
  const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  it("waits when the page is left, and starts again in the next text", async () => {
    const history = await start();
    await screen.findByText("1 of 5", {}, { timeout: 20000 });
    const story = history.location.pathname;
    act(() => history.push("/grammar"));
    await screen.findByRole("heading", { level: 1, name: "Grammar" });
    await wait(5000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.location.pathname).toBe("/grammar");
    expect(localStorage.getItem("vuurtoren.tour")).toBe("pending");
    act(() => history.push(story));
    await screen.findByText("1 of 5", {}, { timeout: 20000 });
  }, 40_000);

  it("waits, unseen, when the text does not load", async () => {
    const services = createMockServices({ latencyMs: 0 });
    vi.spyOn(services, "getReading").mockRejectedValue(new Error("no"));
    const history = await start(services);
    await wait(6000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(history.location.pathname).toMatch(/^\/read\//);
    expect(localStorage.getItem("vuurtoren.tour")).toBe("pending");
    // It is not on screen, so Back is not its to take.
    expect(closeTopmost()).toBe(false);
  }, 40_000);

  it("ends on a phone's Back with the card open, and closes the card", async () => {
    layout("phone");
    await start();
    const first = await screen.findByRole("dialog", { name: /^Tap / }, { timeout: 20000 });
    await userEvent.setup().click(within(first).getByRole("button", { name: "Next" }));
    await screen.findByRole("dialog", { name: "Word details" }, { timeout: 9000 });
    act(() => void closeTopmost());
    await waitFor(() => expect(document.querySelector(".tour-card")).toBeNull());
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
    await waitFor(() =>
      expect(document.querySelector('.k-sheet[data-live="page"][data-state="open"]')).toBeNull(),
    );
  }, 40_000);
});

describe("Esc with the card open", () => {
  it("ends the tour from its own focus, on a phone", async () => {
    layout("phone");
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/"] })}
      />,
    );
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    const user = userEvent.setup();
    const first = await screen.findByRole("dialog", { name: /^Tap / }, { timeout: 20000 });
    await user.click(within(first).getByRole("button", { name: "Next" }));
    const card = await screen.findByRole("group", { name: "Word details" }, { timeout: 9000 });
    await waitFor(() => expect(card).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector(".tour-card")).toBeNull());
    expect(localStorage.getItem("vuurtoren.tour")).toBe("done");
  }, 40_000);
});

describe("the bubble and a tall target", () => {
  it("stays out of the lit part when one side of it has room for the buttons", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.classList.contains("tour-safe")
        ? DOMRect.fromRect({ x: 0, y: 0, width: 1024, height: 768 })
        : DOMRect.fromRect({ x: 10, y: 430, width: 340, height: 320 });
    });
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/"] })}
      />,
    );
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    const card = await screen.findByRole("group", { name: /^Tap / }, { timeout: 20000 });
    // 430 less the spot's edge (6), the gap (12) and the screen's edge (16).
    await waitFor(() => expect(card.style.maxHeight).toBe("396px"));
  }, 40_000);

  it("keeps the whole ring on the screen for a target at its edge", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.classList.contains("tour-safe")
        ? DOMRect.fromRect({ x: 0, y: 0, width: 1024, height: 768 })
        : DOMRect.fromRect({ x: 980, y: 0, width: 44, height: 44 });
    });
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/"] })}
      />,
    );
    await screen.findByRole("heading", { level: 1, name: "Today" });
    act(() => startTour());
    await screen.findByRole("group", { name: /^Tap / }, { timeout: 20000 });
    const { style } = document.querySelector<HTMLElement>(".tour-spot")!;
    // The ring is a line of 2 px around it.
    expect(parseFloat(style.top)).toBe(2);
    expect(parseFloat(style.left) + parseFloat(style.width)).toBe(window.innerWidth - 2);
  }, 40_000);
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

  it("takes a word on screen before scrolling to a better one that is not", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const y = this.getAttribute("data-label") === "introduce" ? 5000 : 10;
      return DOMRect.fromRect({ x: 10, y, width: 40, height: 20 });
    });
    expect(first(word("introduce") + word("gloss"))).toBe("gloss");
  });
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
