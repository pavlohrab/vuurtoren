/** Library's band on a computer: the text to continue, the same one as on Today. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { NEW_TEXTS } from "../../texts050.js";

function open(url: string, patch: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history };
}
const band = () => document.querySelector<HTMLElement>(".lib-now")!;
const never = () => new Promise<never>(() => {});

beforeEach(() => layout("computer"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A book read half, opened last. */
async function half(): Promise<Partial<AppServices>> {
  const [first] = await createMockServices({ latencyMs: 0 }).listTexts();
  const book = { ...first!, lastSegment: 1, pages: 4 };
  delete book.finishedAt;
  return { listTexts: async () => [book] };
}

describe("Library's band", () => {
  it("has the book of Today, with its line, its time and the way on", async () => {
    const patch = await half();
    open("/", patch);
    const go = await screen.findByRole("link", { name: "Continue reading" });
    const today = screen.getByRole("region", { name: "Continue reading" });
    const href = go.getAttribute("href");
    await waitFor(() => expect(today.querySelector("p.cr-q")).not.toBeNull());
    const [title, meta, line] = [".cr-t", ".cr-meta", ".cr-q"].map(
      (s) => today.querySelector(s)!.textContent,
    );
    cleanup();
    open("/library", patch);
    const now = await screen.findByRole("region", { name: "Continue reading" });
    expect(await within(now).findByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      href,
    );
    expect(within(now).getByRole("heading", { level: 2, name: title! })).toBeVisible();
    expect(now.querySelector(".lib-now-m")).toHaveTextContent(meta!);
    await waitFor(() => expect(now.querySelector(".lib-now-q")).toHaveTextContent(line!));
    // The cover opens it too, and says nothing twice.
    expect(now.querySelector(".cr-cover")).toHaveAttribute("aria-hidden", "true");
    expect(now.querySelector(".cr-cover")).toHaveAttribute("href", href);
  });

  it("a new learner's first story opens from it, and is the page's one filled button", async () => {
    const openStory = vi.fn(async () => "t1");
    open("/library", { listTexts: async () => [], openStory });
    const now = await screen.findByRole("region", { name: "Your first story" });
    await screen.findByText(/You have no texts of your own yet/);
    // Add text is there too, but not filled.
    expect(screen.getByRole("link", { name: "Add text" })).toHaveClass("k-btn--secondary");
    expect(document.querySelector("#content .k-btn--primary")).toBeNull();
    const button = within(now).getByRole("button", { name: "Start reading" });
    expect(button).toHaveClass("lib-now-go");
    await userEvent.click(button);
    expect(openStory).toHaveBeenCalledTimes(1);
  });

  it("waits with bars, and with the title shown last", async () => {
    localStorage.setItem("vuurtoren.library.title", "Het boek");
    open("/library", { listTexts: never, storyShelf: never });
    await screen.findByRole("heading", { level: 1, name: "Library" });
    expect(band()).toHaveAttribute("aria-busy", "true");
    expect(band()).toHaveTextContent("Het boek");
    expect(within(band()).queryByRole("heading")).toBeNull();
    expect(within(band()).queryByRole("link")).toBeNull();
  });

  it("says so when there is no story left", async () => {
    const [first] = await createMockServices({ latencyMs: 0 }).listTexts();
    const read = { ...first!, finishedAt: 1 };
    open("/library", { listTexts: async () => [read], storyShelf: async () => [] });
    expect(await screen.findByText(NEW_TEXTS.noStoryHere)).toBeVisible();
    expect(within(band()).queryByRole("link")).toBeNull();
  });

  it("names no text below when there is none", async () => {
    open("/library", { listTexts: async () => [], storyShelf: async () => [] });
    await waitFor(() =>
      expect(band()).toHaveTextContent(/^There is no new story at your level right now\.$/),
    );
  });

  it("stories that cannot be loaded are asked for again", async () => {
    const storyShelf = vi.fn(() => Promise.reject(new Error("no")));
    open("/library", { listTexts: async () => [], storyShelf });
    expect(await screen.findByText(NEW_TEXTS.storiesFailed, {}, { timeout: 9000 })).toBeVisible();
    const before = storyShelf.mock.calls.length;
    await userEvent.click(within(band()).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(storyShelf.mock.calls.length).toBeGreaterThan(before));
  }, 15_000);

  it("the shelves' chips stand in the head of Your texts, before its search button", async () => {
    open("/library");
    const chips = await screen.findByRole("navigation", { name: "Shelves" });
    expect(chips.closest(".lib-own-head")).not.toBeNull();
    expect(chips.nextElementSibling).toHaveClass("lib-find");
  });

  it("a phone has no band, and its chips stand under the head", async () => {
    layout("phone");
    open("/library");
    const chips = await screen.findByRole("navigation", { name: "Shelves" });
    expect(chips.closest(".lib-own-head")).toBeNull();
    expect(band()).toBeNull();
    expect(document.querySelector(".k-psheet")).toBeNull();
  });
});
