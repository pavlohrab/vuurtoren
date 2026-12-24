import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("a title whose longest word is wider than the page", () => {
  /** The room is 328 px; the word is as wide as its size says. */
  const wide = (word: number) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(328);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(word);
  };
  const fit = () => title().style.getPropertyValue("--title-fit");
  afterEach(() => vi.restoreAllMocks());

  it("gets smaller until the word fits", () => {
    wide(410);
    render(<PageHead title="Something" />);
    expect(Number(fit())).toBeCloseTo(0.8, 2);
  });
  it("keeps its size when the word fits", () => {
    wide(328);
    render(<PageHead title="Something" />);
    expect(fit()).toBe("");
  });
  it("keeps its size when no readable size would hold the word", () => {
    wide(900);
    render(<PageHead title="Arbeidsongeschiktheidsverzekering" />);
    expect(fit()).toBe("");
  });
  it("is measured again for another title", () => {
    wide(410);
    const { rerender } = render(<PageHead title="Something" />);
    wide(200);
    rerender(<PageHead title="Words" />);
    expect(fit()).toBe("");
  });
});
