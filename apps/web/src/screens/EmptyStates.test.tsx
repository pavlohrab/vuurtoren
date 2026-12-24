import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, afterEach, vi } from "vitest";
import { App } from "../App.js";
import { layout } from "../shell/testLayout.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices, LearnerSummary } from "../services/types.js";

function setup(path: string, patch: Partial<AppServices> = {}, synced = false) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, synced }), ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

const emptySummary = {
  known: 0,
  learning: 0,
  unknown: 0,
  vocabEstimate: 200,
  lastSync: null,
  sources: [],
};

describe("empty states", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("Progress: no made-up numbers and no dead end before a first sync", async () => {
    setup("/progress", { learnerSummary: async () => emptySummary });
    expect(await screen.findByRole("heading", { level: 2, name: "Each week" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Nothing to measure yet" })).toBeNull();
    expect(screen.queryByText("Estimated vocabulary")).toBeNull();
  });

  it("Words: a real empty state when there are no words at all", async () => {
    setup("/words/all?layout=search", { words: async () => [], wordsToDecide: async () => [] });
    expect(await screen.findByRole("heading", { name: "No words yet" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Add text" })).toBeInTheDocument();
  });

  it("the sidebar: the five places, then the quieter ones; Talk only with AI", async () => {
    setup("/library", { listTexts: async () => [] });
    await screen.findByRole("heading", { name: "No texts of your own yet" });
    const nav = screen.getByRole("navigation", { name: "Main" });
    const names = () =>
      within(nav)
        .getAllByRole("link")
        .map((l) => l.getAttribute("title"))
        .filter(Boolean);
    // One Words entry, with Practice as its own row under it.
    await waitFor(() =>
      expect(names()).toEqual([
        "Today",
        "Library",
        "Words",
        "Practice",
        "Progress",
        "Grammar",
        "Exam",
        "Courses",
        "Talk",
        "Support Vuurtoren",
        "Settings",
      ]),
    );
    expect(within(nav).getByRole("link", { name: "Library" })).toHaveAttribute("data-active");
    expect(within(nav).queryByRole("link", { name: "Read" })).toBeNull();
  });

  it("Progress from an old address: back says Today", async () => {
    layout("phone");
    for (const from of ["practice", "more"]) {
      const { unmount } = render(
        <App
          services={createMockServices({ latencyMs: 0 })}
          history={createMemoryHistory({ initialEntries: [`/progress?from=${from}`] })}
        />,
      );
      const head = await waitFor(() => {
        const found = document.querySelector<HTMLElement>(".progress .k-pagehead-back");
        expect(found).not.toBeNull();
        return found!;
      });
      expect(within(head).getByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
      unmount();
    }
  });

  it("the command palette opens Progress", async () => {
    const user = setup("/");
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Progress/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Progress" })).toBeVisible();
  });

  it("Practice links to Progress with its origin; the More sheet does too", async () => {
    layout("phone");
    const user = setup("/practice");
    const link = await screen.findByRole("link", { name: /^Progress/ });
    expect(link.getAttribute("href")).toContain("from=practice");
    await user.click(await screen.findByRole("button", { name: "More" }));
    const sheet = await screen.findByRole("dialog", { name: "More" });
    const item = within(sheet).getByRole("link", { name: "Progress" });
    expect(item.getAttribute("href")).toContain("from=more");
  });
});
