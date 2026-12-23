/** A day with nothing to do, words that are in Anki, and Enter on Today. */
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "../../services/types.js";
import { demo, renderApp } from "./testKit.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const main = () => within(screen.getByRole("main"));
const noNewWords = async () => ({ met: null, mistakes: null, more: null, topics: [] });
const common = () => ({ ...demo({ day: "none" }), commonWordsAgain: async () => true });

describe("a day with nothing to do", () => {
  it("says so and offers ten new words", async () => {
    renderApp("/", demo({ day: "none" }));
    expect(await screen.findByRole("heading", { name: "No exercises today" })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Learn 10 new words" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/lesson\?more=.*from=today$/),
    );
    expect(main().queryByRole("link", { name: "Practice" })).toBeNull();
    expect(document.querySelectorAll(".k-btn--primary").length).toBeLessThanOrEqual(1);
  });

  it("nothing due and no new words left: the way to Practice", async () => {
    renderApp("/", { ...demo({ day: "none" }), slips: noNewWords, tomorrowDue: async () => null });
    expect(await screen.findByText("No exercises today")).toBeVisible();
    expect(await main().findByRole("link", { name: "Practice" })).toHaveAttribute(
      "href",
      "/practice",
    );
  });

  it("without the common words: they are added, and their lesson opens", async () => {
    const services = common();
    const calls: string[] = [];
    const add = vi.fn((...args: Parameters<AppServices["addStarterLevels"]>) => {
      calls.push("add");
      return services.addStarterLevels(...args);
    });
    // Today's own look makes the empty list anew; Start would keep it.
    const today = () => {
      calls.push("today");
      return services.today();
    };
    const app = renderApp("/", { ...services, today, addStarterLevels: add });
    const offer = await screen.findByRole("button", {
      name: "Start with the most common A1 words",
    });
    expect(screen.queryByRole("link", { name: "Learn 10 new words" })).toBeNull();
    const atLeaving: string[] = [];
    app.history.subscribe(() => {
      if (atLeaving.length === 0) atLeaving.push(...calls.slice(calls.indexOf("add")));
    });
    await userEvent.dblClick(offer);
    await waitFor(() => expect(atLeaving).not.toHaveLength(0));
    expect(atLeaving).toContain("today");
    expect(add).toHaveBeenCalledTimes(1);
  });
});

describe("words in Anki", () => {
  it("no lesson and no count, and the way to move them", async () => {
    renderApp("/", demo({ mode: "connected" }));
    expect(await screen.findByRole("link", { name: "Move my words" })).toHaveAttribute(
      "href",
      "/settings?section=words#cards-h",
    );
    expect(
      screen.getByText(
        "Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/to practice today/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
  });
});

describe("Enter on Today", () => {
  const enter = () => userEvent.keyboard("{Enter}");
  const blur = () => act(async () => (document.activeElement as HTMLElement).blur());
  const opened = async (services: AppServices) => {
    const app = renderApp("/", services);
    await screen.findByRole("heading", { level: 2, name: /Your words|Done for today/ });
    return app;
  };

  it("starts the lesson, but not from a focused button", async () => {
    const app = await opened(demo({ day: "normal" }));
    (await screen.findByRole("button", { name: /to practice today/ })).focus();
    await enter();
    expect(app.history.location.pathname).toBe("/");
    await blur();
    await enter();
    await waitFor(() => expect(app.history.location.pathname).toBe("/lesson"));
  });

  it("pressed twice starts one lesson", async () => {
    const app = await opened(demo({ day: "normal" }));
    const paths: string[] = [];
    app.history.subscribe(() => paths.push(app.history.location.pathname));
    await userEvent.keyboard("{Enter}{Enter}");
    await waitFor(() => expect(paths).toContain("/lesson"));
    expect(paths).toEqual(["/lesson"]);
  });

  it("on a finished day: a lesson by choice in Practice", async () => {
    const app = await opened(demo({ day: "done" }));
    const paths: string[] = [];
    app.history.subscribe(() => paths.push(app.history.location.pathname));
    await enter();
    await waitFor(() => expect(paths[0]).toBe("/practice"));
    expect(paths).not.toContain("/lesson");
  });

  it("not while a dialog is open", async () => {
    const app = await opened(demo({ day: "normal" }));
    await userEvent.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await blur();
    await enter();
    expect(app.history.location.pathname).toBe("/");
  });
});
