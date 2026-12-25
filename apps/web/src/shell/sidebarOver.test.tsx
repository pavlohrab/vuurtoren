import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { closeTopmost } from "./backStack.js";
import { layout } from "./testLayout.js";

const shell = () => document.querySelector(".shell")!;
const page = () => document.querySelector(".main")!;
const nav = () => screen.getByRole("navigation", { name: "Main" });
const button = () => within(nav()).getByRole("button", { name: /^(Expand|Collapse) the sidebar$/ });

async function open(url = "/") {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  await screen.findByRole("heading", { level: 1 });
  await userEvent.click(button());
  return history;
}

describe("the sidebar over the page, under 1200 px", () => {
  beforeEach(() => layout("narrow"));
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("opens on the current place, with the page under it inert", async () => {
    await open();
    expect(shell()).toHaveAttribute("data-over", "open");
    expect(within(nav()).getByRole("link", { name: "Today" })).toHaveFocus();
    expect(page()).toHaveAttribute("inert");
    expect(document.querySelector(".skip-link")).toHaveAttribute("inert");
    expect(button()).toHaveAttribute("aria-expanded", "true");
    expect(button()).toHaveAccessibleName("Collapse the sidebar");
    // One sidebar, so one landmark; and the choice for a wide window stays what it was.
    expect(document.querySelectorAll(".sidebar")).toHaveLength(1);
    expect(shell()).toHaveAttribute("data-sidebar", "expanded");
  });

  it.each([
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["a tap beside it", () => userEvent.click(document.querySelector(".side-scrim")!)],
    ["its button", () => userEvent.click(button())],
    ["the system's Back", async () => act(() => void closeTopmost())],
  ])("closes with %s, and the focus goes back to the button", async (_, close) => {
    await open();
    await close();
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(button()).toHaveFocus();
    expect(button()).toHaveAttribute("aria-expanded", "false");
    expect(button()).toHaveAccessibleName("Expand the sidebar");
    expect(page()).not.toHaveAttribute("inert");
    expect(document.querySelector(".side-scrim")).toBeNull();
  });

  it("closes with a choice, also of the place you are at", async () => {
    const history = await open();
    await userEvent.click(within(nav()).getByRole("link", { name: "Today" }));
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(button()).toHaveFocus();
    await userEvent.click(button());
    await userEvent.click(within(nav()).getByRole("link", { name: "Grammar" }));
    await screen.findByRole("heading", { level: 1, name: "Grammar" });
    expect(history.location.pathname).toBe("/grammar");
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    // Another page gives its heading the focus.
    expect(screen.getByRole("heading", { level: 1, name: "Grammar" })).toHaveFocus();
  });

  it("after a choice of another page its title has the focus", async () => {
    await open();
    await userEvent.click(within(nav()).getByRole("link", { name: "Practice" }));
    const title = await screen.findByRole("heading", { level: 1, name: "Practice" });
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(title).toHaveFocus();
  });

  it.each([
    ["Today", "Today"],
    ["Words", "Words"],
    ["Practice", "Practice"],
    ["Grammar", "Grammar"],
    ["Exam", "Exam"],
    ["Courses", "Courses Beta"],
    ["Progress", "Progress"],
    // A computer opens Settings on its first page.
    ["Settings", "Cards and new words"],
  ])("after the choice of %s its title has the focus", async (link, name) => {
    await open("/library");
    await userEvent.click(within(nav()).getByRole("link", { name: link }));
    const title = await screen.findByRole("heading", { level: 1, name });
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    await waitFor(() => expect(title).toHaveFocus());
  });

  it("closes with the browser's Back, which changes the page", async () => {
    const history = await open("/library");
    await userEvent.click(button());
    await act(async () => history.push("/"));
    await userEvent.click(button());
    expect(shell()).toHaveAttribute("data-over", "open");
    await act(async () => history.back());
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(page()).not.toHaveAttribute("inert");
  });

  it("closing leaves the focus where the choice put it, such as a dialog", async () => {
    await open();
    const dialog = document.body.appendChild(document.createElement("button"));
    act(() => dialog.focus());
    act(() => void closeTopmost());
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(dialog).toHaveFocus();
    dialog.remove();
  });

  it("the theme's button leaves it open, and the palette closes it", async () => {
    await open();
    await userEvent.click(within(nav()).getByRole("button", { name: /Switch theme/ }));
    expect(shell()).toHaveAttribute("data-over", "open");
    await userEvent.click(within(nav()).getByRole("button", { name: "Command menu (Ctrl K)" }));
    expect(shell()).not.toHaveAttribute("data-over");
  });

  it("closed without a choice, a page opened with the browser's Back has the focus on its title", async () => {
    const history = await open("/library");
    await act(async () => history.push("/practice"));
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    await userEvent.click(button());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(shell()).not.toHaveAttribute("data-over"));
    expect(button()).toHaveFocus();
    await act(async () => history.back());
    const title = await screen.findByRole("heading", { level: 1, name: "Library" });
    await waitFor(() => expect(title).toHaveFocus());
  });

  it("while it fades out the page works again, and it can turn back", async () => {
    await open();
    let end = () => {};
    const fade = { transitionProperty: "opacity", finished: new Promise<void>((r) => (end = r)) };
    Object.assign(nav(), { getAnimations: () => [fade] });
    await userEvent.keyboard("{Escape}");
    expect(shell()).toHaveAttribute("data-over", "closing");
    expect(page()).not.toHaveAttribute("inert");
    await userEvent.click(button());
    expect(shell()).toHaveAttribute("data-over", "open");
    await act(async () => end());
    expect(shell()).toHaveAttribute("data-over", "open");
  });

  it("the reader has no such button", async () => {
    const history = createMemoryHistory({ initialEntries: ["/read/t-utrecht"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findByRole("navigation", { name: "Main" });
    expect(screen.queryByRole("button", { name: "Expand the sidebar" })).toBeNull();
  });
});

describe("the sidebar beside the page", () => {
  beforeEach(() => layout("computer"));
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("the choice of Today gives its title the focus, and the app's start does not", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).not.toHaveFocus();
    await userEvent.click(within(nav()).getByRole("link", { name: "Library" }));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    await userEvent.click(within(nav()).getByRole("link", { name: "Today" }));
    const title = await screen.findByRole("heading", { level: 1, name: "Today" });
    await waitFor(() => expect(title).toHaveFocus());
  });
});
