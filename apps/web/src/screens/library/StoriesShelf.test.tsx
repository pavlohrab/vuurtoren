import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { START_LEVEL_KEY, loadStories } from "../../services/stories.js";
import type { AppServices } from "../../services/types.js";

function show(patch: (s: AppServices) => void = () => {}) {
  const services = createMockServices({ latencyMs: 0 });
  patch(services);
  const history = createMemoryHistory({ initialEntries: ["/library"] });
  render(<App services={services} history={history} />);
  return { services, history };
}

/** The shelf with every story at one new-learner coverage, so the level is A1. */
const beginner = (s: AppServices) => {
  const shelf = s.storyShelf.bind(s);
  s.storyShelf = async () => (await shelf()).map((c) => ({ ...c, coverage: 0.1, stretch: true }));
};

const stories = () => screen.findByRole("region", { name: "Stories for you" });
const klaas = async () => within(await stories()).findByRole("button", { name: /Klaas Vaak/ });

describe("Stories for you", () => {
  beforeAll(() => Promise.all([import("../Library.js"), loadStories()]), 30_000);

  it("says Start here on A1", async () => {
    show(beginner);
    await klaas();
    expect((await stories()).textContent).toContain("Start here");
  });

  it("keeps a story's summary as its tooltip", async () => {
    show();
    expect((await klaas()).getAttribute("title")).toMatch(/\w/);
  });

  it("is not there when the stories cannot be loaded", async () => {
    show((s) => {
      s.storyShelf = async () => {
        throw new Error("no stories");
      };
    });
    await screen.findByRole("heading", { name: "Your texts" });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Stories for you" })).toBeNull(),
    );
  });
});
