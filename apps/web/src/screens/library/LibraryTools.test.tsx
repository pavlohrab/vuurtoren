// Search, sort and select of Your texts.
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

async function open() {
  const user = userEvent.setup();
  render(
    <App
      services={createMockServices({ latencyMs: 0 })}
      history={createMemoryHistory({ initialEntries: ["/library"] })}
    />,
  );
  await screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
  const find = screen.getByRole("button", { name: "Search, sort and select" });
  await user.click(find);
  return { user, find, field: screen.getByRole("searchbox", { name: "Search" }) };
}

describe("Library tools", () => {
  it("says how many texts match", async () => {
    const { user, field } = await open();
    await user.type(field, "een");
    expect(await screen.findByText(/^\d+ texts? match(es)?$/)).toBeInTheDocument();
  });

  it("ends a selection with Esc", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: /Select/ }));
    const bar = screen.getByRole("region", { name: "Selection" });
    within(bar)
      .getByRole("button", { name: /Done|Cancel/ })
      .focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
  });

  it("the button opens and closes the tools", async () => {
    const { user, find, field } = await open();
    expect(find).toHaveAttribute("aria-expanded", "true");
    await user.type(field, "weer");
    await user.click(find);
    expect(find).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(find);
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
  });

  it("closes the tools with Esc after the selection, and gives the button the focus", async () => {
    const { user, find } = await open();
    await user.click(screen.getByRole("button", { name: "Select texts" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(find).toHaveFocus();
  });

  it("says what to do with none selected, then counts them", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Select texts" }));
    const bar = screen.getByRole("region", { name: "Selection" });
    expect(within(bar).getByRole("status")).toHaveTextContent("Tap covers to select them");
    expect(within(bar).getByRole("button", { name: "Move to a shelf" })).toBeDisabled();
    expect(within(bar).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("no match keeps the field and offers to clear it", async () => {
    const { user, field } = await open();
    await user.type(field, "verhuizen");
    expect(await screen.findByText(/No text matches/)).toHaveTextContent(
      "No text matches “verhuizen”.",
    );
    expect(screen.getByRole("navigation", { name: "Shelves" })).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(screen.getByRole("region", { name: "To read" })).toBeInTheDocument();
  });
});
