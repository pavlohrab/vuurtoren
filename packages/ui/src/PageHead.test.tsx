import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHead } from "./PageHead.js";

const title = () => screen.getByRole("heading", { level: 1 });

describe("PageHead", () => {
  it("the title is the only h1 and takes focus when the page opens", () => {
    render(<PageHead title="Progress" back={<a href="/">Today</a>} />);
    const h1 = screen.getByRole("heading", { level: 1, name: "Progress" });
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(h1).toHaveAttribute("tabindex", "-1");
    expect(h1).toHaveFocus();
    expect(h1).toHaveAttribute("data-focus-from-open");
    expect(screen.getByRole("link", { name: "Today" })).toBeInTheDocument();
  });

  it("no focus move when asked not to", () => {
    render(<PageHead title="Progress" focusOnOpen={false} />);
    expect(title()).not.toHaveFocus();
    expect(title()).not.toHaveAttribute("data-focus-from-open");
  });

  it("the title row is there with and without an action, and the line only when given", () => {
    const { container, rerender } = render(<PageHead title="Words" />);
    const row = () => container.querySelector(".k-pagehead-row")!;
    expect(row()).toContainElement(title());
    for (const c of [".k-pagehead-back", ".k-pagehead-line", ".k-pagehead-action"])
      expect(container.querySelector(c)).toBeNull();
    rerender(
      <PageHead
        title="Words"
        line="Based on your Anki collection."
        action={<button type="button">Menu of Words</button>}
      />,
    );
    expect(row()).toContainElement(screen.getByRole("button", { name: "Menu of Words" }));
    expect(container.querySelector(".k-pagehead-line")).toHaveTextContent(
      "Based on your Anki collection.",
    );
  });
});
