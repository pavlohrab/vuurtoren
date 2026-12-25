import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Lit } from "./Lit.js";

const marks = (el: Element) => [...el.querySelectorAll("mark.k-lit")].map((m) => m.textContent);

describe("Lit", () => {
  it("marks the spans and keeps the text", () => {
    const { container } = render(
      <p>
        <Lit
          text="Ze neemt een boek mee."
          spans={[
            [18, 21],
            [3, 8],
          ]}
        />
      </p>,
    );
    expect(container.textContent).toBe("Ze neemt een boek mee.");
    expect(marks(container)).toEqual(["neemt", "mee"]);
  });
  it("is the bare text with no span, and never writes a letter twice", () => {
    const { container, rerender } = render(<Lit text="vers" spans={[]} />);
    expect(container.innerHTML).toBe("vers");
    rerender(
      <Lit
        text="vers"
        spans={[
          [0, 3],
          [1, 9],
          [6, 8],
        ]}
      />,
    );
    expect(container.textContent).toBe("vers");
    expect(marks(container)).toEqual(["ver", "s"]);
  });
  it("is underlined in forced colors", () => {
    const css = readFileSync(resolve("src/nextUp.css"), "utf8");
    const rule = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(rule).toMatch(/\.k-lit[^{]*\{[^}]*text-decoration: underline/);
  });
});
