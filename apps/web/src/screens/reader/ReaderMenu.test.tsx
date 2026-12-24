import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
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
  return screen.findByRole("menu", { name: "More reading options" });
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
});
