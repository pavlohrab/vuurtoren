import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("MenuButton on a cover of 0.5.0", () => {
  // library.css gives a finger's ring `width` and `height`, which would beat the `inset`: the ring
  // would be 32 px and stand off the button.
  it("the ring around the button is as large as its inset", () => {
    const css = readFileSync(join(import.meta.dirname, "menuButton.css"), "utf8");
    const ring = css.match(/\.lib-item-menu::before \{[^}]*\}/)![0];
    expect(ring).toContain("inset: -6px;");
    expect(ring).toContain("width: auto;");
    expect(ring).toContain("height: auto;");
  });
});
