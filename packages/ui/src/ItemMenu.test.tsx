import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ItemMenu, type ItemMenuEntry } from "./ItemMenu.js";

/** A screen of this width, as `max-width` queries see it. The function it gives turns it. */
function screenOf(width: number) {
  let now = width;
  const heard = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return now <= Number(/max-width: ([\d.]+)px/.exec(query)?.[1] ?? -1);
    },
    addEventListener: (_: string, changed: () => void) => heard.add(changed),
    removeEventListener: (_: string, changed: () => void) => heard.delete(changed),
  }));
  return (to: number) =>
    act(() => {
      now = to;
      heard.forEach((changed) => changed());
    });
}
afterEach(() => vi.unstubAllGlobals());

const rename = vi.fn();
const ENTRIES: ItemMenuEntry[] = [
  { label: "Delete this text", onSelect: () => {}, danger: true },
  { label: "Rename", onSelect: rename },
  { label: "Move to a shelf", onSelect: () => {}, disabled: true },
  { label: "Edit details", onSelect: () => {} },
];

function show(width: number, items = ENTRIES) {
  screenOf(width);
  render(
    <ItemMenu
      label="Menu of Het weer"
      items={items}
      trigger={<button type="button">Menu of Het weer</button>}
    />,
  );
  return screen.getByRole("button", { name: "Menu of Het weer" });
}

const item = (name: string) => screen.getByRole("menuitem", { name });
const names = () => screen.getAllByRole("menuitem").map((e) => e.textContent);

describe("ItemMenu", () => {
  it("a sheet at 412 and a popover at 1440", async () => {
    const user = userEvent.setup();
    const phone = show(412);
    expect(phone).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(phone);
    expect(phone).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Menu of Het weer" })).toHaveClass("k-sheet--menu");
    expect(document.querySelector(".k-menu")).toBeNull();
    cleanup();

    const desk = show(1440);
    expect(desk).toHaveAttribute("aria-haspopup", "menu");
    await user.click(desk);
    expect(screen.getByRole("menu", { name: "Menu of Het weer" })).toHaveClass("k-menu");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a row of the sheet runs with the focus on the button, so a dialog gives it back", async () => {
    const user = userEvent.setup();
    let at: string | null | undefined;
    const button = show(412, [
      {
        label: "Rename",
        onSelect: () => (at = document.activeElement?.getAttribute("aria-label")),
      },
    ]);
    button.setAttribute("aria-label", "Menu of Het weer");
    await user.click(button);
    await user.click(item("Rename"));
    expect(at).toBe("Menu of Het weer");
  });

  describe.each([412, 1440])("at %i px", (width) => {
    it("Esc closes it and the focus is on the button again", async () => {
      const user = userEvent.setup();
      const button = show(width);
      button.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(item("Rename")).toHaveFocus());
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(button).toHaveAttribute("aria-expanded", "false");
      await waitFor(() => expect(button).toHaveFocus());
    });

    it("arrow keys move in both", async () => {
      const user = userEvent.setup();
      const button = show(width);
      button.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(item("Rename")).toHaveFocus());
      // The disabled row is passed over.
      await user.keyboard("{ArrowDown}");
      await waitFor(() => expect(item("Edit details")).toHaveFocus());
      await user.keyboard("{End}");
      await waitFor(() => expect(item("Delete this text")).toHaveFocus());
      await user.keyboard("{ArrowDown}");
      await waitFor(() => expect(item("Rename")).toHaveFocus());
      await user.keyboard("{ArrowUp}");
      await waitFor(() => expect(item("Delete this text")).toHaveFocus());
      await user.keyboard("{Home}");
      await waitFor(() => expect(item("Rename")).toHaveFocus());
    });

    it("a dangerous row stands last", async () => {
      const user = userEvent.setup();
      await user.click(show(width));
      expect(names()).toEqual(["Rename", "Move to a shelf", "Edit details", "Delete this text"]);
      expect(item("Delete this text")).toHaveAttribute("data-danger");
    });

    it("a chosen row runs once and closes the menu", async () => {
      const user = userEvent.setup();
      rename.mockClear();
      await user.click(show(width));
      await user.click(item("Rename"));
      expect(rename).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    });

    it("a switch row turns and stays, a value row picks one", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPick = vi.fn();
      const button = show(width, [
        { label: "Group by level", checked: false, onChange },
        {
          label: "Source",
          value: "all",
          options: [
            { value: "all", label: "All" },
            { value: "pdf", label: "PDF" },
          ],
          onPick,
        },
      ]);
      await user.click(button);
      const row = screen.getByRole("menuitemcheckbox", { name: "Group by level" });
      expect(row).toHaveAttribute("aria-checked", "false");
      await user.click(row);
      expect(onChange).toHaveBeenCalledWith(true);
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Source" })).toBeInTheDocument();
      expect(screen.getByRole("menuitemradio", { name: "All" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await user.click(screen.getByRole("menuitemradio", { name: "PDF" }));
      expect(onPick).toHaveBeenCalledWith("pdf");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    });
  });

  it("a sheet up to 699 px, a popover from 700", () => {
    expect(show(699)).toHaveAttribute("aria-haspopup", "dialog");
    cleanup();
    expect(show(700)).toHaveAttribute("aria-haspopup", "menu");
  });

  it("an open sheet closes when the phone is turned, and stays closed when turned back", async () => {
    const user = userEvent.setup();
    const turn = screenOf(412);
    render(
      <ItemMenu
        label="Menu of Het weer"
        items={ENTRIES}
        trigger={<button type="button">M</button>}
      />,
    );
    await user.click(screen.getByRole("button", { name: "M" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    turn(915);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("button", { name: "M" })).toHaveAttribute("aria-haspopup", "menu");
    turn(412);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "M" })).toHaveAttribute("aria-expanded", "false");
  });

  it("the sheet says what it acts on, and the button keeps its own click", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    screenOf(412);
    render(
      <ItemMenu
        label="Menu of Het weer"
        title={<span lang="nl">Het weer</span>}
        items={ENTRIES}
        trigger={
          <button type="button" onClick={onClick}>
            M
          </button>
        }
      />,
    );
    await user.click(screen.getByRole("button", { name: "M" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toHaveTextContent("Het weer");
  });

  it("the sheet's rows are 500, as the mock's", () => {
    const css = readFileSync(join(import.meta.dirname, "itemMenu.css"), "utf8");
    expect(css.match(/\.k-item-row \{[^}]*\}/)![0]).toContain("font-weight: 500;");
  });
});

it.each([412, 1440])("the line under a row's label stands in the menu at %i", async (width) => {
  const user = userEvent.setup();
  await user.click(
    show(width, [{ label: "Remove", line: "Its pages are left out.", onSelect: () => {} }]),
  );
  expect(item("Remove Its pages are left out.")).toBeVisible();
});
