/** Progress on a computer: the sheet with the goals and the coast, and the columns under it. */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { NEW_TEXTS } from "../../texts050.js";
import { demo, renderApp } from "../today/testKit.js";

beforeEach(() => layout("computer"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** With the demo's texts; `native` false has the words in Anki. */
const library = (native: boolean) =>
  createMockServices({ latencyMs: 0, native, demoLibrary: true });
const never = () => new Promise<never>(() => {});
const open = (services: AppServices = library(true)) => renderApp("/progress", services);
const sheet = () => document.querySelector<HTMLElement>(".k-psheet")!;
const way = (level = "A2") => screen.findByRole("region", { name: `On your way to ${level}` });
const titles = () =>
  [...document.querySelectorAll(".progress-cols > * h2")].map((h) => h.textContent);

describe("Progress on a computer", () => {
  it("has the goals on the sheet, each a link to its page", async () => {
    open();
    const goals = await way();
    expect(sheet()).toContainElement(goals);
    expect(sheet()).toContainElement(screen.getByRole("heading", { level: 1, name: "Progress" }));
    for (const [name, href] of [
      [/^Words for A2 1,202 of 1,600/, "/words/map"],
      [/^Grammar 9 of 17 topics/, "/grammar"],
      [/^Reading 2,350 of 5,000 words/, "/library"],
    ] as const)
      expect(within(goals).getByRole("link", { name })).toHaveAttribute("href", href);
    expect(
      within(goals).getByText(
        "You still have 250 A1 words to build and 148 A2 words to understand.",
      ),
    ).toBeVisible();
    expect(
      await within(goals).findByRole("link", { name: "Practice building A1 words" }),
    ).toBeVisible();
  });

  it("has the map as the one way to Your route, and no strip of the coast", async () => {
    const { history } = open();
    await way();
    await waitFor(() => expect(sheet().querySelector(".cm-ground")).not.toBeNull());
    expect(document.querySelector(".co-strip")).toBeNull();
    // One in the whole page: the title of the goals has none here.
    await userEvent.click(screen.getByRole("link", { name: "Your route" }));
    await waitFor(() => expect(history.location.pathname).toBe("/route"));
  });

  it("the sections stand under the sheet in the order of a phone, and the postcard", async () => {
    const card = { days: 6, words: 212, finished: 0, sentence: null };
    const weekPostcard = async (from: number) => ({ from, to: from + 6 * 86_400_000, ...card });
    open({ ...library(true), weekPostcard });
    await screen.findByRole("heading", { level: 2, name: "Reading" });
    await waitFor(() =>
      expect(titles()).toEqual(["Words", "Days in a row", "Each week", "Grammar at A2", "Reading"]),
    );
    expect(await screen.findByRole("button", { name: "Last week's postcard" })).toBeVisible();
  });

  it("with words in Anki it has two goals, the way to move them, and no Words", async () => {
    open(library(false));
    const goals = await way();
    expect(await within(goals).findByRole("link", { name: "Move my words" })).toBeVisible();
    expect(goals.querySelectorAll(".k-goal")).toHaveLength(2);
    await screen.findByRole("heading", { level: 2, name: "Reading" });
    await waitFor(() =>
      expect(titles()).toEqual(["Days in a row", "Each week", "Grammar at A2", "Reading"]),
    );
  });

  it("the goals have the same room while they are read", async () => {
    open({ ...demo({ day: "normal" }), route: never });
    await screen.findByRole("heading", { level: 1, name: "Progress" });
    expect(sheet().querySelector(".pl-desk[aria-hidden]")).not.toBeNull();
    // The bars of @app/ui, as high as three goals.
    expect(sheet().querySelectorAll('.k-goals[data-as="stack"][aria-busy] .k-goal')).toHaveLength(
      3,
    );
    expect(screen.getByRole("link", { name: "Your route" })).toBeVisible();
  });

  it("a route that fails keeps the room, says so, and Try again brings the goals", async () => {
    const services = demo({ day: "normal" });
    let fails = true;
    const route = async () => (fails ? Promise.reject(new Error("x")) : services.route());
    open({ ...services, route });
    const line = await screen.findByText(NEW_TEXTS.goalsFailed);
    expect(line.closest(".pl-desk")).not.toBeNull();
    expect(sheet()).toContainElement(line);
    fails = false;
    await userEvent.click(within(sheet()).getByRole("button", { name: "Try again" }));
    await way();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "Progress" })).toHaveFocus(),
    );
  });

  it("a goal full for the first time draws its bar full", async () => {
    const services = demo({ day: "normal" });
    const route = await services.route();
    const full = { ...route, current: { ...route.current, grammar: { have: 17, need: 17 } } };
    localStorage.setItem("vuurtoren.progress.seen", "[]");
    open({ ...services, route: async () => full });
    await way();
    const filled = [...sheet().querySelectorAll(".k-goal:has([data-fill]) .k-goal-name")];
    expect(filled.map((g) => g.textContent)).toEqual(["Grammar"]);
    expect(localStorage.getItem("vuurtoren.progress.seen")).toContain("A2:Grammar");
  });
});
