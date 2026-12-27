// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouteView } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "./testKit.js";

// The coast of a computer is TodayRoute.tsx.
beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const routeView = () => demo({ day: "normal" }).route();
const coast = () => screen.findByRole("link", { name: /Grammar.*Open Progress/ });

describe("the coast", () => {
  it("shows the three goals of the level as one link to Progress", async () => {
    const services = demo({ day: "normal" });
    const view = await routeView();
    renderApp("/", { ...services, route: async () => view });
    const link = await coast();
    expect(link).toHaveAttribute("href", "/progress");
    const n = (v: number) => v.toLocaleString("en-US");
    const { words, grammar, reading } = view.current;
    expect(link).toHaveAccessibleName(
      `Words for A2 ${n(words!.have)} of ${n(words!.need)} Grammar ${grammar.have} of ${grammar.need} topics Reading ${n(reading.have)} of ${n(reading.need)} words Open Progress`,
    );
    const drawing = link.querySelector("svg.co-strip")!;
    expect(drawing).toHaveAttribute("aria-hidden", "true");
    expect([...drawing.querySelectorAll("text")].map((t) => t.textContent)).toEqual([
      "A1",
      "A2",
      "B1",
      "B2",
    ]);
  });

  it("has grammar and reading with the words in Anki", async () => {
    const view = await routeView();
    const current: RouteView["current"] = { ...view.current, words: null };
    renderApp("/", {
      ...demo({ mode: "connected" }),
      route: async () => ({ ...view, current }),
    });
    expect(await coast()).not.toHaveAccessibleName(/Words for/);
  });

  it("is left out when the route fails, and the page works", async () => {
    renderApp("/", {
      ...demo({ day: "normal" }),
      route: async () => {
        throw new Error("x");
      },
    });
    expect(await screen.findByRole("link", { name: "Start lesson" })).toBeVisible();
    await waitFor(() => expect(screen.queryByText(/Grammar.*topics/)).toBeNull());
    expect(document.querySelector(".co-strip")).toBeNull();
  });

  it("marks your own level on the coast", async () => {
    renderApp("/", demo({ day: "normal" }));
    const marked = (await coast()).querySelectorAll(".co-lv--next");
    expect([...marked].map((t) => t.textContent)).toEqual(["A2"]);
  });

  it("keeps its room with bars while it loads, and empty when the route fails", async () => {
    let fail: (e: Error) => void = () => {};
    const late = new Promise<RouteView>((_, reject) => (fail = reject));
    renderApp("/", { ...demo({ day: "normal" }), route: () => late });
    await screen.findByRole("link", { name: "Start lesson" });
    const room = () => document.querySelector<HTMLElement>(".co-wait");
    expect(room()).not.toBeNull();
    expect(room()).toBeVisible();
    fail(new Error("x"));
    await waitFor(() => expect(room()).not.toBeVisible());
  });

  it("says how many words are started while none has reached the goal", async () => {
    const view = await routeView();
    const words = { have: 0, need: 800, parts: [], started: 10 };
    renderApp("/", {
      ...demo({ day: "normal" }),
      route: async () => ({ ...view, current: { ...view.current, words } }),
    });
    expect(await coast()).toHaveAccessibleName(/Words for A2 0 of 800\s*,\s*10 started\s+Grammar/);
  });

  it("has one bar for the week marks while the page loads", async () => {
    renderApp("/", { ...demo({ day: "normal" }), today: () => new Promise<never>(() => {}) });
    await screen.findByRole("status");
    expect(document.querySelector(".td-week-wait")).not.toBeNull();
    expect(document.querySelector(".td-week")).toBeNull();
  });
});
