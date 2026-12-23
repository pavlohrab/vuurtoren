import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DropdownMenu } from "./DropdownMenu.js";

function show(onSelect = vi.fn()) {
  render(
    <DropdownMenu
      className="lib-menu"
      trigger={<button type="button">Menu of Het weer</button>}
      items={[
        { label: "Rename", onSelect },
        { label: "Move", onSelect: () => {} },
        { label: "Delete", onSelect: () => {}, danger: true },
      ]}
    />,
  );
  return screen.getByRole("button", { name: "Menu of Het weer" });
}

const item = (name: string) => screen.getByRole("menuitem", { name });

describe("DropdownMenu", () => {
  it("opens a menu from its button and returns focus on Esc", async () => {
    const user = userEvent.setup();
    const button = show();
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    expect(button).toHaveAttribute("aria-expanded", "false");
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu", { name: "Menu of Het weer" })).toBeInTheDocument();
    await waitFor(() => expect(item("Rename")).toHaveFocus());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(item("Move")).toHaveFocus());
    await user.keyboard("{End}");
    await waitFor(() => expect(item("Delete")).toHaveFocus());
    await user.keyboard("{Home}");
    await waitFor(() => expect(item("Rename")).toHaveFocus());
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(item("Delete")).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("a chosen row runs and closes the menu", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    await user.click(show(onSelect));
    await user.click(item("Rename"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("the menu does not lock the page", async () => {
    const user = userEvent.setup();
    await user.click(show());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(document.body.style.pointerEvents).toBe("");
    expect(document.body.style.overflow).toBe("");
    expect(document.body).not.toHaveAttribute("data-scroll-locked");
  });

  it("the menu is marked for reduced motion and keeps its caller's look", async () => {
    const user = userEvent.setup();
    await user.click(show());
    const menu = screen.getByRole("menu");
    expect(menu).toHaveAttribute("data-rm-fade");
    expect(menu).toHaveClass("k-popover", "k-menu", "lib-menu");
    expect(item("Delete")).toHaveClass("k-menu-item");
    expect(item("Delete")).toHaveAttribute("data-danger");
    expect(item("Rename")).not.toHaveAttribute("data-danger");
  });

  it.each(["touch", "pen"])("a %s that starts a scroll leaves it closed", (pointerType) => {
    const button = show();
    fireEvent.pointerDown(button, { pointerType, button: 0 });
    fireEvent.pointerCancel(button, { pointerType });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("a tap opens it, and a second tap closes it for good", async () => {
    const user = userEvent.setup();
    const button = show();
    const tap = () => user.pointer({ keys: "[TouchA]", target: button });
    await tap();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // Radix listens for a press outside only after a tick.
    await new Promise((r) => setTimeout(r, 10));
    await tap();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
    await tap();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("a pen's tap opens it, as a finger's does", () => {
    const button = show();
    fireEvent.pointerDown(button, { pointerType: "pen", button: 0 });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.pointerUp(button, { pointerType: "pen", button: 0 });
    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("a mouse opens it as it presses down", () => {
    const button = show();
    fireEvent.pointerDown(button, { pointerType: "mouse", button: 0 });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // The click that follows changes nothing.
    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("Space opens it from the keyboard", async () => {
    const user = userEvent.setup();
    show().focus();
    await user.keyboard(" ");
    await waitFor(() => expect(item("Rename")).toHaveFocus());
  });

  // As a screen reader sends it.
  it("a click with no press before it opens it, and a second one closes it", () => {
    const button = show();
    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(button);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("a canceled touch does not decide a later click", () => {
    const button = show();
    fireEvent.pointerDown(button, { pointerType: "touch", button: 0 });
    fireEvent.pointerCancel(button, { pointerType: "touch" });
    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("a mouse press does not decide a later click", () => {
    const button = show();
    fireEvent.pointerDown(button, { pointerType: "mouse", button: 0 });
    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
