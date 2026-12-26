// @vitest-environment jsdom
import { wordsToBuild } from "../../services/progressData.js";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WordRungRow } from "@app/core";
import { NEW_TEXTS } from "../../texts050.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "../today/testKit.js";
import { ProgressPlate } from "./ProgressPlate.js";
import { renderSection } from "./testRender.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const meter = (name: string) => screen.findByRole("meter", { name });
const MOVE =
  "Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.";

describe("the plate of Progress", () => {
  it("the plate and Today say the same numbers", async () => {
    // The coast of Today is the phone's.
    layout("phone");
    const services = demo({ day: "normal" });
    renderApp("/", services);
    const coast = () => document.querySelector("a.co-row");
    await waitFor(() => expect(coast()).not.toBeNull(), { timeout: 5000 });
    const today = coast()!.textContent!;
    cleanup();
    vi.unstubAllGlobals();
    renderSection(<ProgressPlate />, services);
    expect(await screen.findByRole("heading", { name: "On your way to A2" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Your route/ })).toBeVisible();
    for (const [name, said] of [
      ["Words for A2", "1,202 of 1,600"],
      ["Grammar", "9 of 17 topics"],
      ["Reading", "2,350 of 5,000 words"],
    ] as const) {
      expect(await meter(name)).toHaveAttribute("aria-valuetext", said);
      expect(today).toContain(`${name} ${said}`);
    }
    expect(screen.getByText(/398 to go: 250 A1 words to build/)).toBeVisible();
  });

  it("with Anki two goals and one button", async () => {
    renderSection(<ProgressPlate />, demo({ mode: "connected" }));
    expect(await screen.findByText(MOVE)).toBeVisible();
    expect(screen.getAllByRole("meter")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Move my words" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Practice building/ })).toBeNull();
  });

  it("the link practices words that wait for Build", async () => {
    const rows = Array.from({ length: 14 }, (_, i): WordRungRow => ({
      key: `w${i}`,
      rank: i + 1,
      credit: i < 12 ? 1 : 2,
      pKnown: 0,
      use: false,
    }));
    renderSection(<ProgressPlate />, {
      ...demo({ day: "normal" }),
      wordRungs: async () => rows,
    });
    const link = await screen.findByRole("link", { name: "Practice building A1 words" });
    expect(
      screen.getByText("A word counts after you get it right on 2 different days."),
    ).toBeVisible();
    const url = new URL(link.getAttribute("href")!, "http://x");
    expect(url.pathname).toBe("/practice");
    expect(url.searchParams.get("words")).toBe(wordsToBuild(rows, "A1", 10).join(","));
    expect(url.searchParams.get("words")!.split(",")).toHaveLength(10);
    // The router puts quotes around a text that reads as a number, as for `start`.
    expect(url.searchParams.get("rung")).toBe(`"2"`);
  });

  it("keeps the room of the link and its line while the words load", async () => {
    let come: (rows: WordRungRow[]) => void = () => {};
    const rows = new Promise<WordRungRow[]>((r) => (come = r));
    const { container } = renderSection(<ProgressPlate />, {
      ...demo({ day: "normal" }),
      wordRungs: () => rows,
    });
    const line = await screen.findByText(
      "A word counts after you get it right on 2 different days.",
    );
    expect(line).toHaveClass("pl-none");
    const order = () =>
      [...container.querySelectorAll(".pl-build, .pl-build ~ .k-hint")].map((e) => e.localName);
    expect(order()).toEqual(["span", "p"]);
    await act(async () => come([{ key: "w1", rank: 1, credit: 1, pKnown: 0, use: false }]));
    await screen.findByRole("link", { name: /Practice building/ });
    expect(order()).toEqual(["a", "p"]);
    expect(line).not.toHaveClass("pl-none");
  });

  it("says that the route failed, and Try again brings the goals", async () => {
    const services = demo({ day: "normal" });
    let fails = true;
    const { container } = renderSection(<ProgressPlate />, {
      ...services,
      route: async () => (fails ? Promise.reject(new Error("no")) : services.route()),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(NEW_TEXTS.goalsFailed);
    expect(container.querySelector(".pl-wait")).toBeNull();
    fails = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "On your way to A2" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a bar fills only the first time it is seen full", async () => {
    const services = demo({ day: "normal" });
    const route = await services.route();
    const full = {
      ...route,
      current: { ...route.current, grammar: { have: 17, need: 17 } },
    };
    const open = () => renderSection(<ProgressPlate />, { ...services, route: async () => full });
    // What the device saw last: nothing full.
    localStorage.setItem("vuurtoren.progress.seen", "[]");
    open();
    expect(await meter("Grammar")).toHaveAttribute("data-fill");
    await waitFor(() =>
      expect(localStorage.getItem("vuurtoren.progress.seen")).toContain("A2:Grammar"),
    );
    cleanup();
    open();
    expect(await meter("Grammar")).not.toHaveAttribute("data-fill");
  });

  it("says B2 reached, and has no link for words that are all built", async () => {
    const services = demo({ day: "normal" });
    const route = await services.route();
    const stops = route.state.stops.map((s) => ({ ...s, reachedAt: 1 }));
    const words = route.current.words!;
    const parts = words.parts.map((p) => (p.rung === 2 ? { ...p, have: p.need } : p));
    renderSection(<ProgressPlate />, {
      ...services,
      route: async () => ({
        ...route,
        state: { ...route.state, place: "B2", stops },
        current: { ...route.current, words: { ...words, parts } },
      }),
    });
    expect(await screen.findByRole("heading", { name: "B2 reached" })).toBeVisible();
    await waitFor(() => expect(screen.queryByText(/Practice building/)).toBeNull());
  });

  it("draws the coast at most 340 wide, so it grows with a wider plate", async () => {
    const at = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 471 } as DOMRect);
    renderSection(<ProgressPlate />, demo({ day: "normal" }));
    await meter("Grammar");
    expect(document.querySelector(".co-strip")).toHaveAttribute("viewBox", "0 0 340 96");
    at.mockRestore();
  });
});
