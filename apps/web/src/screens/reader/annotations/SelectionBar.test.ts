/**
 * Where the selection bar sits: on the selection, and for a selection over both pages of a Book
 * spread, on one page's part (the held word's page), never across the spine.
 */
import { act, render } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  openSide,
  selBox,
  selectedWords,
  sentenceRun,
  translateSide,
  usePageBoundary,
} from "./SelectionBar.js";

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

describe("Translate: the bar sits against the selected sentences", () => {
  /** Two sentences of words and a full stop each: 0-2 + "." (3), then 4-5 + "." (6). */
  const tokens = [
    { i: 0, sent: 0, is_word: true },
    { i: 1, sent: 0, is_word: true },
    { i: 2, sent: 0, is_word: true },
    { i: 3, sent: 0, is_word: false },
    { i: 4, sent: 1, is_word: true },
    { i: 5, sent: 1, is_word: true },
    { i: 6, sent: 1, is_word: false },
  ];

  it("the run is the whole sentences, first word to last word", () => {
    expect(sentenceRun(tokens, { first: 1, last: 1 })).toEqual({ first: 0, last: 2 });
    expect(sentenceRun(tokens, { first: 2, last: 4 })).toEqual({ first: 0, last: 5 });
  });

  it("the selected words, or none when the selection is whole sentences", () => {
    expect(selectedWords(tokens, { first: 1, last: 2 })).toEqual(new Set([1, 2]));
    expect(selectedWords(tokens, { first: 2, last: 4 })).toEqual(new Set([2, 3, 4]));
    expect(selectedWords(tokens, { first: 0, last: 2 })).toBeUndefined();
    expect(selectedWords(tokens, { first: 0, last: 5 })).toBeUndefined();
    // Starts on a sentence's first word, ends inside the next one: the words.
    expect(selectedWords(tokens, { first: 0, last: 4 })).toEqual(new Set([0, 1, 2, 3, 4]));
  });

  const bounds = { top: 0, bottom: 900 };
  it("keeps the side it had when the bar fits there", () => {
    expect(translateSide(rect(0, 300, 300, 60), bounds, "top", 200)).toEqual({
      side: "top",
      room: 280,
    });
    expect(translateSide(rect(0, 300, 300, 60), bounds, "bottom", 200)).toEqual({
      side: "bottom",
      room: 520,
    });
  });

  it("takes the other side only when the bar does not fit where it was", () => {
    // 100 px above the sentences, 740 below.
    expect(translateSide(rect(0, 120, 300, 40), bounds, "top", 200)).toEqual({
      side: "bottom",
      room: 720,
    });
  });

  it("no room on either side: the side with more", () => {
    expect(translateSide(rect(0, 100, 300, 600), bounds, "bottom", 400)).toEqual({
      side: "bottom",
      room: 180,
    });
  });
});

describe("usePageBoundary", () => {
  it("the bar's page box follows a window resize", () => {
    const area = document.createElement("div");
    area.className = "book";
    const root = document.createElement("div");
    root.innerHTML = '<span class="k-tok" data-i="0">zus</span>';
    area.appendChild(root);
    document.body.appendChild(area);
    let box = { left: 0, top: 100, width: 800, height: 600 };
    area.getBoundingClientRect = () =>
      ({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;
    let got: HTMLElement | null = null;
    function Probe() {
      const page = usePageBoundary(root, 0, area);
      got = page.box;
      return createElement(Fragment, null, page.node);
    }
    const view = render(createElement(Probe));
    expect(got!.style.top).toBe("100px");
    box = { left: 0, top: 60, width: 700, height: 500 };
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(got!.style.top).toBe("60px");
    expect(got!.style.width).toBe("700px");
    view.unmount();
  });
});

describe("openSide", () => {
  const bounds = { top: 0, bottom: 800 };
  // The popover's gap to the words and to the edge: 20 px on each side.
  it("above the words when the bar with its note's pane fits there", () => {
    expect(openSide(rect(100, 400), bounds, 300)).toBe("top");
  });
  it("under the words when it fits only there", () => {
    expect(openSide(rect(100, 200), bounds, 300)).toBe("bottom");
  });
  it("on the side with more room when it fits on neither", () => {
    const small = { top: 0, bottom: 400 };
    expect(openSide(rect(100, 150), small, 300)).toBe("bottom");
    expect(openSide(rect(100, 250), small, 300)).toBe("top");
  });
});
