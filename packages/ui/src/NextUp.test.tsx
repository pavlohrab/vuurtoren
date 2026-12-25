import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Meter } from "./Meter.js";
import { NextUp } from "./NextUp.js";

describe("NextUp", () => {
  it("has its name as a heading, then state, bar, Dutch line and button", () => {
    const { container } = render(
      <NextUp
        name="Lezen, set 2"
        state="Not started"
        meter={<Meter value={33} label="Words known" />}
        line="Wanneer kun je bellen?"
        action={<button type="button">Practice</button>}
      />,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Lezen, set 2" })).toBeInTheDocument();
    expect(screen.getByText("Wanneer kun je bellen?")).toHaveAttribute("lang", "nl");
    expect(screen.getByRole("meter")).toBeInTheDocument();
    expect(container.textContent).toBe("Lezen, set 2 Not startedWanneer kun je bellen?Practice");
  });
  it("leaves no element for what it has not", () => {
    const { container } = render(<NextUp name="Next for you" />);
    expect(container.innerHTML).toBe(
      '<div class="k-nx"><div class="k-nx-main"><div class="k-nx-head"><h2 class="k-nx-name">Next for you</h2></div></div></div>',
    );
  });
});
