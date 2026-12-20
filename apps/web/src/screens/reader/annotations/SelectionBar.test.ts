/**
 * Where the selection bar sits: on the selection, and for a selection over both pages of a Book
 * spread, on one page's part (the held word's page), never across the spine.
 */
import { afterEach, describe, expect, it } from "vitest";
import { selBox } from "./SelectionBar.js";

const rect = (left: number, top: number, width = 40, height = 20) =>
  ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
  }) as DOMRect;

/**
 * A spread: columns 400 px wide with a 40 px gap, the first from x 100. Words 0 and 1 end the
 * left page (its last line, y 500); words 2 and 3 open the right page (its first line, y 100).
 */
function spread(): HTMLElement {
  document.body.innerHTML = `
    <div class="book" style="--book-col: 400px; --book-gap: 40px">
      <div class="book-vp"><div class="book-flow"><div class="reader-turn">
        <span class="k-tok" data-i="0">a</span> <span class="k-tok" data-i="1">b</span>
        <span class="k-tok" data-i="2">c</span> <span class="k-tok" data-i="3">d</span>
      </div></div></div>
    </div>`;
  const at: Record<string, DOMRect> = {
    "0": rect(380, 500),
    "1": rect(440, 500),
    "2": rect(540, 100),
    "3": rect(600, 100),
  };
  document.querySelector<HTMLElement>(".book-vp")!.getBoundingClientRect = () =>
    rect(100, 0, 840, 800);
  for (const w of document.querySelectorAll<HTMLElement>(".k-tok")) {
    const r = at[w.dataset["i"]!]!;
    w.getBoundingClientRect = () => r;
    w.getClientRects = () => [r] as unknown as DOMRectList;
  }
  return document.querySelector<HTMLElement>(".reader-turn")!;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("selBox", () => {
  it("a selection on one line: from its first word's start to its last word's end", () => {
    const root = spread();
    const box = selBox(root, { first: 0, last: 1 });
    expect([box.left, box.right]).toEqual([380, 480]);
    expect(box.height).toBeGreaterThan(20);
  });

  it("over the spine, held on the left page: the left page only, never a negative height", () => {
    const root = spread();
    const box = selBox(root, { first: 0, last: 3 }, 0);
    expect(box.height).toBeGreaterThan(20);
    expect(box.top).toBeLessThan(500);
    expect(box.bottom).toBeGreaterThan(520);
    // Inside the left page's column (100 to 500).
    expect(box.left).toBeGreaterThanOrEqual(100);
    expect(box.right).toBeLessThanOrEqual(500);
  });

  it("over the spine, held on the right page: the right page only", () => {
    const root = spread();
    const box = selBox(root, { first: 0, last: 3 }, 3);
    expect(box.height).toBeGreaterThan(20);
    expect(box.top).toBeLessThan(100);
    expect(box.bottom).toBeGreaterThan(120);
    // Inside the right page's column (540 to 940).
    expect(box.left).toBeGreaterThanOrEqual(540);
    expect(box.right).toBeLessThanOrEqual(940);
  });
});
