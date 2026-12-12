/** Tests for review fixes in the UI package. */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Reader } from "./Reader.js";
import { Tabs } from "./Tabs.js";
import { fixture } from "./test-fixtures.js";

const TEXT = "Ik bel je morgen op.\n\nHet huis is groot.";

describe("accessibility and redraws", () => {
  it("the English gloss under a Dutch word is marked as English", () => {
    const f = fixture(TEXT);
    const huis = f.tokens.find((t) => TEXT.slice(t.start, t.end) === "huis")!;
    const { container } = render(<Reader {...f} mode="gloss" glosses={{ [huis.i]: "house" }} />);
    expect(container.querySelector(".k-gloss-mark")).toHaveAttribute("lang", "en");
  });

  it("a tab switch without panels doesn't point at panels", () => {
    render(
      <Tabs
        aria-label="Mode"
        value="a"
        onValueChange={() => undefined}
        items={[
          { value: "a", label: "Read" },
          { value: "b", label: "Gloss" },
        ]}
      />,
    );
    for (const tab of screen.getAllByRole("tab")) expect(tab).not.toHaveAttribute("aria-controls");
  });

  it("the Reader is memo'd, so the page's own state changes don't draw every word", () => {
    expect(Reader).toHaveProperty("$$typeof", Symbol.for("react.memo"));
  });
});
