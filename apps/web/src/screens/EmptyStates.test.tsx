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
  it("Progress: one next step and no made-up estimate before a first sync", async () => {
    setup("/progress", { learnerSummary: async () => emptySummary });
    expect(await screen.findByRole("heading", { name: "Nothing to measure yet" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Set up your words" })).toBeInTheDocument();
    expect(screen.queryByText("Estimated vocabulary")).toBeNull();
  });

  it("Progress: the estimate appears once Anki was synced", async () => {
    setup("/progress", {}, true);
    expect(await screen.findByText("Estimated vocabulary")).toBeInTheDocument();
    expect(screen.getByText(/Anki collection, synced/)).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", {
        name: "Cards added in the last 12 weeks that you know today",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reading per week" })).toBeInTheDocument();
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

  it("Progress opened from Practice: back says Practice and the phone tab bar lights Practice", async () => {
    layout("phone");
    setup("/progress?from=practice", {
      aiStatus: async () => ({ configured: false, provider: null, model: null }) as never,
    });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: /^Practice/ })).toHaveAttribute("data-active"),
    );
    expect(within(nav).getByRole("link", { name: /^Words/ })).not.toHaveAttribute("data-active");
    expect(within(nav).queryByRole("link", { name: "Talk" })).toBeNull();
    const back = (await screen.findAllByRole("link", { name: "Practice" })).find(
      (l) => !nav.contains(l),
    );
    expect(back).toHaveAttribute("href", "/practice");
  });

  it("Progress opened from More: back goes to the page before it", async () => {
    render(
      <App
        services={{ ...createMockServices({ latencyMs: 0, synced: false }) }}
        history={createMemoryHistory({
          initialEntries: ["/exam", "/progress?from=more"],
          initialIndex: 1,
        })}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { level: 1, name: /exam/i })).toBeVisible();
  });

  it("Progress from More with no history falls back to Practice", async () => {
    setup("/progress?from=more");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    const back = (await screen.findAllByRole("link", { name: "Practice" })).find(
      (l) => !nav.contains(l),
    );
    expect(back).toHaveAttribute("href", "/practice");
  });

  it("Progress with no origin (a direct load) leads back to Today, as Android's Back does", async () => {
    setup("/progress");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const back = (await screen.findAllByRole("link", { name: "Today" })).find(
      (l) => !nav.contains(l) && l.classList.contains("words-room-back"),
    );
    expect(back).toHaveAttribute("href", "/");
  });

  it("the command palette opens Progress, with Today as the way back", async () => {
    const user = setup("/");
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await user.click(await screen.findByRole("option", { name: /Progress/ }));
    const nav = screen.getByRole("navigation", { name: "Main" });
    const back = (await screen.findAllByRole("link", { name: "Today" })).find(
      (l) => !nav.contains(l) && l.classList.contains("words-room-back"),
    );
    expect(back).toHaveAttribute("href", "/");
  });

  it("Progress with synced words but no recent activity keeps the full page", async () => {
    setup("/progress", {
      learnerSummary: async () => ({
        ...emptySummary,
        known: 2000,
        learning: 300,
        lastSync: Date.now(),
      }),
      activity: async () => [],
    });
    expect(await screen.findByRole("heading", { name: "Reading per week" })).toBeVisible();
    expect(screen.queryByText("Your weeks show here after your first lesson.")).toBeNull();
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

  it("Progress on day one: the numbers and one line, no charts", async () => {
    setup("/progress", {
      learnerSummary: async () => ({ ...emptySummary, lastSync: Date.now() }),
      activity: async () => [],
    });
    expect(await screen.findByText("Your weeks show here after your first lesson.")).toBeVisible();
    expect(screen.getByText("Known words")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Reading per week" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Reviews per week" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Practice per week" })).toBeNull();
    expect(screen.queryByText("No reviews yet")).toBeNull();
  });

  it("Progress on day one: no week of zeros while the word counts are still on the way", async () => {
    let counts!: (s: LearnerSummary) => void;
    let activityAsked!: () => void;
    const asked = new Promise<void>((r) => (activityAsked = r));
    setup("/progress", {
      learnerSummary: () => new Promise((r) => (counts = r)),
      activity: async () => {
        activityAsked();
        return [];
      },
    });
    await asked;
    await screen.findByRole("heading", { name: "Progress" });
    // The activity is in, the word counts are not: nothing says what week it is yet.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("heading", { name: "This week" })).toBeNull();
    expect(screen.queryByText("Pages read")).toBeNull();
    counts({ ...emptySummary, lastSync: Date.now() });
    expect(await screen.findByText("Your weeks show here after your first lesson.")).toBeVisible();
    expect(screen.queryByText("Pages read")).toBeNull();
  });

  it("the demo (synced) shows no Connect Anki banner", async () => {
    setup("/library", {}, true);
    await screen.findAllByRole("link", { name: "Het weer" });
    expect(screen.queryByRole("button", { name: "Connect Anki" })).toBeNull();
  });

  it("one h1 per page: the top-bar title is not a heading", async () => {
    setup("/");
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("plain errors", () => {
  it("Import: plain cause, Try again and details; no stale progress", async () => {
    const user = setup("/import", {
      importText: async (_input, onProgress) => {
        onProgress?.("Analyzing the text…");
        throw new Error("NLP /analyze/text: HTTP 502, not JSON: ");
      },
    });
    await user.type(await screen.findByLabelText("Dutch text"), "Ik bel mijn zus op.");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This text could not be added.");
    expect(alert).toHaveTextContent(/can't reach the server that prepares texts/);
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(alert).getByText("Technical details")).toBeInTheDocument();
    expect(screen.queryByText("Analyzing the text…")).toBeNull();
  });
});
