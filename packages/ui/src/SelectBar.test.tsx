import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DropdownMenu } from "./DropdownMenu.js";
import { SelectBar } from "./SelectBar.js";

describe("SelectBar", () => {
  it("is a region with a polite count, Cancel and the caller's buttons", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <SelectBar count="2 texts" onCancel={onCancel}>
        <button type="button">Move to a shelf</button>
      </SelectBar>,
    );
    const bar = screen.getByRole("region", { name: "Selection" });
    expect(screen.getByRole("status")).toHaveTextContent("2 texts");
    expect([...bar.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "Cancel",
      "Move to a shelf",
    ]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("says its height while it is there, for what stands above it", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(141);
    const height = () => document.documentElement.style.getPropertyValue("--selectbar-h");
    const { unmount } = render(<SelectBar count="2 texts" onCancel={() => {}} children={null} />);
    expect(height()).toBe("141px");
    unmount();
    expect(height()).toBe("");
    vi.restoreAllMocks();
  });

  it("Esc in the bar ends it, but not the Esc that closes its own menu", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <SelectBar count="2 words to add" onCancel={onCancel}>
        <DropdownMenu
          trigger={<button type="button">More</button>}
          items={[{ label: "Deck", onSelect: () => {} }]}
        />
      </SelectBar>,
    );
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Cancel" }).focus();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
