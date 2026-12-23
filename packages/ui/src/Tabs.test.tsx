/** Tabs: the optional count after a tab's label. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Tabs } from "./Tabs.js";

const tabs = (items: Parameters<typeof Tabs>[0]["items"]) =>
  render(<Tabs aria-label="Panel" value="a" onValueChange={() => undefined} items={items} />);

describe("Tabs", () => {
  it("shows a count after the label, and the tab's name carries it", () => {
    tabs([
      { value: "a", label: "Contents", content: "x" },
      { value: "b", label: "Highlights", count: 3, content: "y" },
    ]);
    const tab = screen.getByRole("tab", { name: "Highlights 3" });
    expect(tab.querySelector(".k-tabs-count")).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: "Contents" }).querySelector(".k-tabs-count")).toBeNull();
  });

  it("a count of 0 shows nothing", () => {
    tabs([{ value: "a", label: "Highlights", count: 0, content: "x" }]);
    expect(
      screen.getByRole("tab", { name: "Highlights" }).querySelector(".k-tabs-count"),
    ).toBeNull();
  });

  it("only ruled tabs have the ruled class", () => {
    const items = [{ value: "a", label: "Paste" }];
    const { rerender } = render(<Tabs value="a" onValueChange={() => undefined} items={items} />);
    expect(screen.getByRole("tablist")).not.toHaveClass("k-tabs-list--ruled");
    rerender(<Tabs ruled value="a" onValueChange={() => undefined} items={items} />);
    expect(screen.getByRole("tablist")).toHaveClass("k-tabs-list--ruled");
  });
});
