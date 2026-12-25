/** Today on a computer: the sheet with the lesson and the coast, the goals, and two columns. */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "./testKit.js";

beforeEach(() => layout("computer"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const sheet = () => document.querySelector<HTMLElement>(".k-psheet")!;
const start = () => screen.findByRole("link", { name: "Start lesson" });
const reading = () => screen.findByRole("region", { name: /^(Continue reading|Next to read)$/ });

describe("Today on a computer", () => {
  it("the sheet has the title, the week, the lesson and the way to Your route", async () => {
    const { history } = renderApp("/", demo({ day: "normal" }));
    const lesson = await start();
    expect(sheet()).toContainElement(lesson);
    expect(sheet()).toContainElement(screen.getByRole("heading", { level: 1, name: "Today" }));
    expect(sheet()).toContainElement(screen.getByRole("link", { name: /^Days in a row/ }));
    expect(sheet()).not.toContainElement(await reading());
    await waitFor(() => expect(sheet().querySelector(".cm-ground")).not.toBeNull());
    await userEvent.click(within(sheet()).getByRole("link", { name: "Your route" }));
    await waitFor(() => expect(history.location.pathname).toBe("/route"));
  });

  it("each goal opens its own page", async () => {
    renderApp("/", demo({ day: "normal" }));
    const words = await screen.findByRole("link", { name: /^Words for A2 / });
    expect(words).toHaveAttribute("href", "/words");
    expect(screen.getByRole("link", { name: /^Grammar \d+ of \d+ topics/ })).toHaveAttribute(
      "href",
      "/grammar",
    );
    expect(screen.getByRole("link", { name: /^Reading [\d,]+ of [\d,]+ words/ })).toHaveAttribute(
      "href",
      "/library",
    );
    expect(document.querySelector(".co-row")).toBeNull();
  });

  it("keeps room for the words started, when there were some at the last look", async () => {
    const view = await demo({ day: "normal" }).route();
    const words = { have: 0, need: 800, parts: [], started: 10 };
    const route = async () => ({ ...view, current: { ...view.current, words } });
    renderApp("/", { ...demo({ day: "normal" }), route });
    await screen.findByRole("link", { name: /^Words for A2 .*10 started/ });
    cleanup();
    renderApp("/", { ...demo({ day: "normal" }), route: () => new Promise<never>(() => {}) });
    await start();
    expect(document.querySelector(".td-goals-wait")).toHaveAttribute("data-note");
  });

  it("the part used last stands under Continue reading, and not in Optional", async () => {
    renderApp("/", demo({ day: "normal" }));
    const optional = await screen.findByRole("region", { name: "Optional" });
    const exam = await screen.findByRole("link", { name: /Exam.*Lezen/ });
    expect(optional).not.toContainElement(exam);
    const [main, side, ...more] = document.querySelector<HTMLElement>(".td-cols")!.children;
    expect(more).toEqual([]);
    expect(main).toContainElement(await reading());
    expect(main).toContainElement(exam);
    expect([...side!.children]).toEqual([optional]);
  });

  it("Optional has your mistakes, and not the words you met", async () => {
    renderApp("/", demo({ day: "normal" }));
    await screen.findByRole("link", { name: /Your mistakes this week/ });
    expect(screen.queryByText("Words you met while reading")).toBeNull();
  });

  it("only the part used last: no empty Optional", async () => {
    const none = { met: null, mistakes: null, more: null, topics: [] };
    renderApp("/", {
      ...demo({ day: "normal" }),
      slips: async () => none,
      todayShelf: async () => [],
    });
    await screen.findByRole("link", { name: /Exam.*Lezen/ });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Optional" })).toBeNull());
  });

  it("reading first: the book is on the sheet and the lesson under it", async () => {
    renderApp("/", { ...demo({ day: "normal" }), todayFirst: async () => "reading" });
    const lesson = await start();
    expect(sheet()).toContainElement(await reading());
    expect(sheet()).not.toContainElement(lesson);
    expect(lesson).toHaveClass("k-btn--secondary");
  });

  it("words in Anki: the book is on the sheet, and two goals", async () => {
    renderApp("/", demo({ mode: "connected" }));
    await waitFor(async () => expect(sheet()).toContainElement(await reading()));
    await waitFor(() => expect(document.querySelectorAll(".k-goal")).toHaveLength(2));
    expect(document.querySelector(".td-move")).not.toBeNull();
    expect(sheet().querySelector(".td-move")).toBeNull();
  });

  it("the route fails: no goals, no map, and the lesson stands", async () => {
    const route = async () => Promise.reject(new Error("x"));
    renderApp("/", { ...demo({ day: "normal" }), route });
    await start();
    expect(document.querySelector(".k-goal")).toBeNull();
    expect(document.querySelector(".cm-ground")).toBeNull();
  });

  it("the day's list lies over the page: Escape and a click beside it close it", async () => {
    renderApp("/", demo({ day: "normal" }));
    const count = await screen.findByRole("button", { name: "40 to practice today" });
    await userEvent.click(count);
    expect(count).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(document.querySelector(".td-step b")!);
    expect(count).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(count).toHaveAttribute("aria-expanded", "false");
    expect(count).toHaveFocus();
    await userEvent.click(count);
    await userEvent.click(screen.getByRole("heading", { level: 1 }));
    expect(count).toHaveAttribute("aria-expanded", "false");
  });
});

describe("Today on a phone", () => {
  it("has no sheet, and the coast opens Progress", async () => {
    layout("phone");
    renderApp("/", demo({ day: "normal" }));
    await start();
    expect(document.querySelector(".k-psheet, .k-goals, .cm-ground")).toBeNull();
    const coast = await screen.findByRole("link", { name: /Grammar .* Open Progress$/ });
    expect(coast).toHaveClass("co-row");
    const optional = await screen.findByRole("region", { name: "Optional" });
    await within(optional).findByRole("link", { name: /Words you met while reading/ });
    expect(within(optional).getByRole("link", { name: /Exam.*Lezen/ })).toBeVisible();
  });
});
