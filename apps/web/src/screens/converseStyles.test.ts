import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cssRules } from "../../../../packages/ui/src/test-fixtures.js";

const rules = cssRules(readFileSync("src/screens/converse.css", "utf8"));

describe("Talk's field and Send", () => {
  it("Send is as high as the field at every width, over the look's smaller icon buttons", () => {
    // packages/ui look050.css makes `.k-btn.k-btn--icon:not(.play-btn)` 32 px with a mouse.
    const send = rules.find(
      (r) => r.selector === ':root [data-look="0.5"] .cv-compose .k-btn.k-btn--icon.cv-send',
    );
    expect(send?.at).toEqual([]);
    expect(send?.body).toContain("width: 44px");
    expect(send?.body).toContain("min-height: 44px");
    expect(send?.body).toContain("height: 44px");
  });

  it("lines in the field grow with the letters", () => {
    const field = rules.find((r) => r.selector === ".cv-compose .cv-field");
    // A height in px stays where it is under large letters, and the lines lie over each other.
    expect(field?.body).toMatch(/line-height: [\d.]+;/);
  });
});
