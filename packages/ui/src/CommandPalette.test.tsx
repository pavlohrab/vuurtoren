/** The row that Enter takes is the row that a screen reader hears, and it is in view. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type CommandGroup, CommandPalette } from "./CommandPalette.js";

const entry = (id: string, label = id, keywords: string[] = [], first = false) => ({
  ...{ id, label, keywords, first },
  onSelect: () => {},
});
const PAGES: CommandGroup = {
  heading: "Pages",
  entries: [
    entry("today", "Today", [], true),
    entry("add", "Add text", ["new"], true),
    entry("words", "Words", [], true),
    entry("settings", "Settings", [], true),
  ],
};
const TEXTS: CommandGroup = {
  heading: "Texts",
  entries: ["Een regenachtige dag", "Het weer in mei", "Wij wonen aan zee"].map((t) => entry(t)),
};
const FOUND: CommandGroup = { heading: "Your words", entries: [entry("w:weer", "weer")] };

let seen: Element[] = [];
beforeEach(() => {
  seen = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = function () {
    seen.push(this);
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const palette = (groups: CommandGroup[]) => (
  <CommandPalette open onOpenChange={() => {}} groups={groups} />
);
/** The label of the highlighted row, after it is checked that it is the one that is heard and seen. */
async function highlighted(): Promise<string | null> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0));
  });
  const rows = screen.queryAllByRole("option", { selected: true });
  expect(rows.length).toBeLessThanOrEqual(1);
  const input = screen.getByRole("combobox");
  expect(input.getAttribute("aria-activedescendant")).toBe(rows[0]?.id ?? null);
  if (rows[0]) expect(seen.filter((x) => x.role === "option" || x.id).at(-1)).toBe(rows[0]);
  return rows[0]?.textContent ?? null;
}
const type = (value: string) =>
  fireEvent.change(screen.getByRole("combobox"), { target: { value } });
const press = (key: string) => fireEvent.keyDown(screen.getByRole("combobox"), { key });

it("while the learner types", async () => {
  render(palette([PAGES, TEXTS]));
  expect(await highlighted()).toBe("Today");
  type("w");
  expect(await highlighted()).toBe("Words");
  type("set");
  expect(await highlighted()).toBe("Settings");
  type("een");
  expect(await highlighted()).toBe("Een regenachtige dag");
  type("xyz");
  expect(await highlighted()).toBeNull();
  type("");
  expect(await highlighted()).toBe("Today");
});

it("when the words come later", async () => {
  const { rerender } = render(palette([PAGES, TEXTS]));
  type("weer");
  expect(await highlighted()).toBe("Het weer in mei");
  rerender(palette([PAGES, TEXTS, FOUND]));
  expect(await highlighted()).toBe("weer");
});

it("after the arrow keys, and when the list then changes", async () => {
  const { rerender } = render(palette([PAGES, TEXTS]));
  await highlighted();
  for (let i = 0; i < 5; i++) press("ArrowDown");
  expect(await highlighted()).toBe("Het weer in mei");
  rerender(palette([PAGES, FOUND, TEXTS]));
  expect(await highlighted()).toBe("Het weer in mei");
  type("t");
  expect(await highlighted()).toBe("Today");
});

it("a row under the pointer is heard, and the list does not move under the pointer", async () => {
  render(palette([PAGES, TEXTS]));
  await highlighted();
  seen = [];
  const row = screen.getByRole("option", { name: "Settings" });
  fireEvent.pointerMove(row);
  // In a browser the mouse event comes after what the pointer event changed.
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  fireEvent.mouseMove(row);
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  expect(row).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("combobox")).toHaveAttribute("aria-activedescendant", row.id);
  expect(seen).toEqual([]);
});
