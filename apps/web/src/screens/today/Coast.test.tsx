// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RouteView } from "../../services/types.js";
import { demo, renderApp } from "./testKit.js";

afterEach(() => localStorage.clear());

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

  it("has one bar for the week marks while the page loads", async () => {
    renderApp("/", { ...demo({ day: "normal" }), today: () => new Promise<never>(() => {}) });
    await screen.findByRole("status");
    expect(document.querySelector(".td-week-wait")).not.toBeNull();
    expect(document.querySelector(".td-week")).toBeNull();
  });
});
