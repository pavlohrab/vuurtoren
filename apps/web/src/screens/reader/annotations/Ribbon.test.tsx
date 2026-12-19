import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Ribbon } from "./Ribbon.js";

describe("bookmark ribbon button", () => {
  it("is a button named by its label, not pressed without a bookmark", () => {
    render(<Ribbon marked={false} label="Bookmark this page" onToggle={() => {}} />);
    const b = screen.getByRole("button", { name: "Bookmark this page" });
    expect(b).toHaveAttribute("aria-pressed", "false");
    expect(b).toHaveAttribute("type", "button");
  });

  it("is pressed with a bookmark", () => {
    render(<Ribbon marked label="Bookmark this paragraph" onToggle={() => {}} />);
    expect(screen.getByRole("button", { name: "Bookmark this paragraph" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("a tap calls onToggle once", async () => {
    const onToggle = vi.fn();
    render(<Ribbon marked={false} label="Bookmark this page" onToggle={onToggle} />);
    await userEvent.click(screen.getByRole("button", { name: "Bookmark this page" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("its tooltip names the B key: add without a bookmark, remove with one", () => {
    const { rerender } = render(
      <Ribbon marked={false} label="Bookmark this page" onToggle={() => {}} />,
    );
    expect(screen.getByRole("button")).toHaveAttribute("title", "Bookmark this page (B)");
    rerender(<Ribbon marked label="Bookmark this page" onToggle={() => {}} />);
    expect(screen.getByRole("button")).toHaveAttribute("title", "Remove the bookmark (B)");
  });
});
