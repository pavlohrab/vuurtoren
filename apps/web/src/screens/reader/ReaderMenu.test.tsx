import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GrammarTopic } from "@app/content";
import { ReaderMenu, ShortcutsDialog } from "./ReaderMenu.js";

async function openMenu(more: Partial<Parameters<typeof ReaderMenu>[0]> = {}) {
  const menu = () => (
    <ReaderMenu
      buttonRef={createRef()}
      open
      onOpenChange={vi.fn()}
      view="menu"
      onViewChange={vi.fn()}
      textId="t"
      summary="94% of this text known"
      about="A1 words, A2 grammar, 233 words"
      grammar={{ value: null, topics: [], suggested: [], onChange: vi.fn(), unavailable: false }}
      readingFocus={false}
      onFocusMode={undefined}
      onEditDetails={vi.fn()}
      onShortcuts={vi.fn()}
      {...more}
    />
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: menu }),
    history: createMemoryHistory(),
  });
  render(<RouterProvider router={router} />);
  return more.view === "grammar"
    ? screen.findByRole("searchbox")
    : screen.findByRole("menu", { name: "More reading options" });
}

describe("ReaderMenu", () => {
  it("starts with two lines of facts: the share known, and the text's levels and words", async () => {
    await openMenu();
    expect(screen.getByText(/94% of this text known/)).toBeVisible();
    expect(screen.getByText(/A1 words, A2 grammar, 233 words/)).toBeVisible();
  });

  it("no focus mode in the menu on a phone", async () => {
    await openMenu();
    expect(screen.queryByRole("menuitem", { name: /focus mode/i })).toBeNull();
  });

  it("the text's facts have commas, each line its own, with no words before them", async () => {
    await openMenu();
    expect(screen.getByText("94% of this text known")).toBeVisible();
    expect(screen.getByText("A1 words, A2 grammar, 233 words")).toBeVisible();
    expect(screen.queryByText(/About this text|·/)).toBeNull();
  });

  it("Show grammar says that a second view follows", async () => {
    const menu = await openMenu();
    expect(menu.querySelector(".rmenu-value svg")).not.toBeNull();
  });
});

describe("the Show grammar list", () => {
  const usual = window.matchMedia;
  afterEach(() => {
    window.matchMedia = usual;
  });
  const topic = (id: string, title: string) => ({
    topic: { id, title, level: "A2" } as GrammarTopic,
    count: 2,
  });
  async function openList(mouse: boolean, onChange = vi.fn()) {
    window.matchMedia = (query: string) => ({
      ...usual.call(window, query),
      matches: mouse && query === "(hover: hover) and (pointer: fine)",
    });
    const topics = [topic("perfectum", "Perfect"), topic("passief", "Passive")];
    await openMenu({
      view: "grammar",
      grammar: { value: null, topics, suggested: [], onChange, unavailable: false },
    });
    return screen.findByRole("searchbox", { name: "Search grammar topics" });
  }

  it("with a mouse it opens with the focus on its search field", async () => {
    expect(await openList(true)).toHaveFocus();
  });

  it("on a touch screen the search field waits for a tap, so no keyboard comes up", async () => {
    expect(await openList(false)).not.toHaveFocus();
  });

  it("the arrows go from the search field through the topics and back", async () => {
    const search = await openList(true);
    const [first, second] = screen.getAllByRole("option");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second!, { key: "ArrowUp" });
    fireEvent.keyDown(first!, { key: "ArrowUp" });
    expect(search).toHaveFocus();
  });
});

describe("the reader's list of shortcuts", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "⌘ K"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "Ctrl K"],
  ])("names the key of the keyboard: %s", (agent, key) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
    const { unmount } = render(<ShortcutsDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText("Command menu").closest(".rkeys-row")).toHaveTextContent(
      `${key}Command menu`,
    );
    expect(screen.getByText("Text size").closest(".rkeys-row")).toHaveTextContent(
      `${key.replace("K", "+ −")}Text size`,
    );
    unmount();
    vi.restoreAllMocks();
  });

  it("names the arrows, which turn the page or scroll a screen", () => {
    render(<ShortcutsDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByText("← →").closest(".rkeys-row")).toHaveTextContent(
      "← →Turn the page, or scroll a screen",
    );
  });
});
