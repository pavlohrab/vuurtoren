import { describe, expect, it } from "vitest";
import { placeAt } from "./keepPlace.js";

const rect = (el: Element, top: number, bottom: number) => {
  el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect;
  return el;
};

describe("placeAt", () => {
  it("is the innermost element at the top edge, or the first one under it", () => {
    const page = rect(document.createElement("div"), -300, 900);
    const list = rect(page.appendChild(document.createElement("ul")), -200, 400);
    rect(list.appendChild(document.createElement("li")), -200, -10);
    const seen = rect(list.appendChild(document.createElement("li")), -10, 60);
    rect(list.appendChild(document.createElement("li")), 60, 130);
    expect(placeAt(page, 0)).toBe(seen);
    // Between two of them: the one that comes next.
    rect(seen, 5, 60);
    expect(placeAt(page, 0)).toBe(seen);
  });

  it("leaves out what is not drawn", () => {
    const page = rect(document.createElement("div"), 0, 100);
    rect(page.appendChild(document.createElement("div")), 0, 0);
    expect(placeAt(page, 0)).toBe(page);
  });
});
