/** Practice before there is anything to practice. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import { readStartLevel, storyToStart } from "../../services/stories.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "../today/testKit.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

/** A learner who has met no word and practiced nothing. */
function empty(more: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0, native: true, day: "normal" });
  return {
    base,
    services: {
      ...base,
      lessonSources: async () => ({ weak: null, tomorrow: [] }),
      slips: async () => {
        const { topics } = await base.slips("practice");
        return { met: null, mistakes: null, more: null, topics };
      },
      practiceOverview: async () => ({
        ...(await base.practiceOverview()),
        due: 0,
        dueBySkill: {},
        newAvailable: 0,
        learned: 0,
        lastSession: null,
        cardWords: 0,
      }),
      ...more,
    } as AppServices,
  };
}

const TITLE = { name: "Nothing to practice yet" };

describe("Practice with nothing to practice", () => {
  it("says so, with the story to read, above the grammar topics", async () => {
    const { base, services } = empty();
    const story = storyToStart(await base.storyShelf(), readStartLevel())!;
    renderApp("/practice", services);
    expect(await screen.findByRole("heading", TITLE)).toBeVisible();
    expect(await screen.findByRole("button", { name: `Read ${story.title}` })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Grammar" })).toBeVisible();
    for (const name of ["Words", "Exercises", "Games"])
      expect(screen.queryByRole("heading", { name })).toBeNull();
  });

  it("without a story it offers Find something to read", async () => {
    renderApp("/practice", empty({ storyShelf: async () => [] }).services);
    expect(await screen.findByRole("link", { name: "Find something to read" })).toHaveAttribute(
      "href",
      "/library",
    );
  });

  it("waits with its button until it knows the story", async () => {
    renderApp("/practice", empty({ storyShelf: () => new Promise(() => undefined) }).services);
    await screen.findByRole("heading", TITLE);
    expect(screen.queryByRole("button", { name: /^Read / })).toBeNull();
    expect(screen.queryByRole("link", { name: "Find something to read" })).toBeNull();
  });

  it("on a day without exercises it has no row for the day and no sentence about it", async () => {
    layout("phone");
    const { base, services } = empty();
    const view = (await base.today())!;
    renderApp("/practice", {
      ...services,
      today: async () => ({
        ...view,
        next: null,
        counting: false,
        progress: { ...view.progress, total: 0, done: 0, finished: true, lessons: 0 },
      }),
    });
    await screen.findByRole("heading", TITLE);
    await waitFor(() => expect(screen.queryByText("Open Today")).toBeNull());
    expect(document.body.textContent).toContain("Practice anything you like here.");
    expect(document.body.textContent).not.toContain("Your lessons for today are on Today");
    expect(document.body.textContent).not.toContain("No exercises today");
  });

  it("does not say it to someone who has words", async () => {
    renderApp("/practice", demo({ day: "normal" }));
    await screen.findByRole("heading", { name: "Exercises" });
    expect(screen.queryByRole("heading", TITLE)).toBeNull();
  });
});
