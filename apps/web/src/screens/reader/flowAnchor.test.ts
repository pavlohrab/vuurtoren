import { describe, expect, it } from "vitest";
import {
  firstVisibleWord,
  isOwnTap,
  segmentAtChar,
  wordAtChar,
  wordEnd,
  wordStart,
} from "./flowAnchor.js";

/** A root of words, each with a fake line box: [top, bottom]. */
function fakeRoot(lines: [number, number][]): HTMLElement {
  const root = document.createElement("div");
  lines.forEach(([top, bottom], i) => {
    const el = document.createElement("span");
    el.className = "k-tok";
    el.dataset["i"] = String(i);
    el.getBoundingClientRect = () =>
      ({ top, bottom, left: 0, right: 10, width: 10, height: bottom - top }) as DOMRect;
    root.appendChild(el);
  });
  return root;
}

const charOf = (i: number) => i * 10;

describe("firstVisibleWord", () => {
  it("picks the first word whose line is partly visible", () => {
    // Word 1 is cut by the top edge (bottom 60 is below viewTop 50).
    const root = fakeRoot([
      [0, 20],
      [40, 60],
      [60, 80],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)).toEqual({ first: 1, i: 1, char: 10, last: 2 });
  });

  it("skips a word that ends exactly at the top edge", () => {
    const root = fakeRoot([
      [0, 50],
      [50, 70],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)?.i).toBe(1);
  });

  it("counts an open blank at the edge as on screen, and never as the word", () => {
    const root = fakeRoot([
      [0, 20],
      [20, 40],
      [40, 60],
      [60, 80],
    ]);
    for (const k of [1, 3]) {
      const el = root.children[k] as HTMLElement;
      el.className = "k-cloze";
      delete el.dataset["i"];
      el.dataset["blank"] = String(k);
    }
    expect(firstVisibleWord(root, 20, 400, charOf)).toEqual({ first: 1, i: 2, char: 20, last: 3 });
  });

  it("returns null when nothing is on screen", () => {
    const root = fakeRoot([
      [0, 20],
      [500, 520],
    ]);
    expect(firstVisibleWord(root, 50, 400, charOf)).toBeNull();
    expect(firstVisibleWord(fakeRoot([]), 0, 100, charOf)).toBeNull();
  });
});

describe("a word broken over two lines by a hyphen", () => {
  const line = (top: number, left = 0, width = 10) =>
    ({ top, bottom: top + 20, left, right: left + width, width, height: 20 }) as DOMRect;
  /** Word 1 starts on the line at 20 and ends on the line at 40, where word 2 is too. */
  const broken = () => {
    const root = fakeRoot([
      [20, 40],
      [20, 60],
      [40, 60],
    ]);
    const [, word] = root.querySelectorAll<HTMLElement>(".k-tok");
    word!.getClientRects = () => [line(20, 90), line(40)] as unknown as DOMRectList;
    return { root, word: word! };
  };

  it("is where it starts, so a view from its second line starts at the next word", () => {
    const { root, word } = broken();
    expect(wordStart(word)).toMatchObject({ top: 20, left: 90 });
    expect(firstVisibleWord(root, 20, 400, charOf)?.i).toBe(0);
    expect(firstVisibleWord(root, 45, 400, charOf)?.i).toBe(2);
  });

  it("ends on its last line, which stays when the word is no longer broken", () => {
    expect(wordEnd(broken().word)).toMatchObject({ top: 40 });
  });

  it("does not start in the empty box a browser leaves at the end of the line before", () => {
    const { word } = broken();
    word.getClientRects = () => [line(20, 90, 0), line(40)] as unknown as DOMRectList;
    expect(wordStart(word)).toMatchObject({ top: 40, left: 0 });
  });
});

describe("wordAtChar", () => {
  const root = fakeRoot([
    [0, 20],
    [20, 40],
    [40, 60],
  ]);
  const at = (char: number) => wordAtChar(root, char, charOf)?.dataset["i"];
  it("is the word at the character, or the first one after it", () => {
    expect(at(10)).toBe("1");
    // A quote or a dash before the word.
    expect(at(8)).toBe("1");
    expect(at(999)).toBe("2");
  });
  it("is null in a text without words", () => {
    expect(wordAtChar(fakeRoot([]), 0, charOf)).toBeNull();
  });
});

describe("segmentAtChar", () => {
  const plans = [
    { segment: { charStart: 0, charEnd: 100 } },
    { segment: { charStart: 100, charEnd: 250 } },
    { segment: { charStart: 250, charEnd: 300 } },
  ];
  it("maps page starts and ends", () => {
    expect(segmentAtChar(plans, 0)).toBe(0);
    expect(segmentAtChar(plans, 99)).toBe(0);
    expect(segmentAtChar(plans, 100)).toBe(1);
    expect(segmentAtChar(plans, 249)).toBe(1);
    expect(segmentAtChar(plans, 250)).toBe(2);
  });
  it("is -1 outside every page", () => {
    expect(segmentAtChar(plans, 300)).toBe(-1);
    expect(segmentAtChar(plans, -1)).toBe(-1);
  });
});

describe("isOwnTap", () => {
  it("a selection handle's tap is its own: the book neither turns nor shows the bars", () => {
    const h = document.createElement("div");
    h.dataset["selHandle"] = "end";
    document.body.appendChild(h);
    expect(isOwnTap(h)).toBe(true);
    h.remove();
  });
});
