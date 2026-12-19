/**
 * Book's screens measured from outside BookPages, on the fake phone layout: four words a screen.
 */
import { act, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BookHandle, type BookScreen, BookPages } from "../BookPages.js";
import { fakeBookLayout } from "../fakeFlowLayout.js";
import { WORD } from "../flowAnchor.js";
import { DEFAULT_PREFS } from "../readerPrefs.js";
import { bookTicks, bookmarkScreens, screenOfChar } from "./bookPlace.js";

const WORDS = 30;
const charOf = (i: number) => (i < WORDS ? i * 10 : undefined);

let restore: () => void = () => {};
afterEach(() => restore());

function renderBook() {
  const handle = createRef<BookHandle>();
  const seen: BookScreen[] = [];
  const book = (layoutKey: string) => (
    <BookPages
      pageKey="p"
      layoutKey={layoutKey}
      prefs={{ ...DEFAULT_PREFS, turn: "none", justify: false }}
      lang="nl"
      start={null}
      charOf={charOf}
      onOpen={() => {}}
      canLeave={() => false}
      onLeave={() => {}}
      onScreen={(s) => seen.push(s)}
      onMiddle={() => {}}
      lift={0}
      handle={handle}
    >
      {Array.from({ length: WORDS }, (_, i) => (
        <span key={i} className="k-tok" data-i={i}>
          w{i}{" "}
        </span>
      ))}
    </BookPages>
  );
  const view = render(book("a"));
  const stage = document.querySelector<HTMLElement>(".book")!;
  return {
    handle,
    stage,
    last: () => seen[seen.length - 1]!,
    relayout: (key: string) => act(() => view.rerender(book(key))),
  };
}

describe("screenOfChar", () => {
  it("is the screen BookPages reports for its first word, also after a relayout", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBeGreaterThan(2));
    act(() => b.handle.current!.go(2));
    await waitFor(() => expect(b.last().screen).toBe(2));
    const first = b.last().anchor!.first!;
    expect(screenOfChar(b.stage, charOf(first)!, charOf, b.last().screens)).toBe(2);
    expect(screenOfChar(b.stage, charOf(first - 1)!, charOf, b.last().screens)).toBe(1);

    // The screens now start one word earlier: the word before joins screen 2.
    restore();
    restore = fakeBookLayout(3);
    b.relayout("b");
    await waitFor(() => expect(b.last().anchor?.first).not.toBe(first));
    const now = b.last();
    expect(screenOfChar(b.stage, charOf(now.anchor!.first!)!, charOf, now.screens)).toBe(
      now.screen,
    );
    expect(now.anchor!.first).toBe(first - 1);
  });

  it("is null before the book is laid out, and with no word", () => {
    const stage = document.createElement("div");
    stage.className = "book";
    stage.innerHTML = `<div class="book-inner"><div class="book-flow"><span class="k-tok" data-i="0">a</span></div></div>`;
    expect(screenOfChar(stage, 0, charOf, 3)).toBeNull();
    stage.style.setProperty("--book-per", "1");
    stage.style.setProperty("--book-col", "300");
    stage.style.setProperty("--book-gap", "40");
    stage.querySelector(".k-tok")!.remove();
    expect(screenOfChar(stage, 0, charOf, 3)).toBeNull();
  });

  it("a spread's step is both pages and both gaps", () => {
    const stage = document.createElement("div");
    stage.className = "book";
    stage.innerHTML = `<div class="book-inner"><div class="book-flow">${Array.from(
      { length: 8 },
      (_, i) => `<span class="k-tok" data-i="${i}">w</span>`,
    ).join("")}</div></div>`;
    document.body.append(stage);
    stage.style.setProperty("--book-per", "2");
    stage.style.setProperty("--book-col", "400px");
    stage.style.setProperty("--book-gap", "48px");
    // Two words a column: a screen (two columns) is 896 px.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const i = this.dataset["i"];
      const left = i === undefined ? 0 : Math.floor(Number(i) / 2) * 448;
      return {
        left,
        right: left + 10,
        top: 0,
        bottom: 10,
        width: 10,
        height: 10,
        x: left,
        y: 0,
      } as DOMRect;
    };
    restore = () => {
      Element.prototype.getBoundingClientRect = rect;
      stage.remove();
    };
    expect(screenOfChar(stage, charOf(3)!, charOf, 2)).toBe(0);
    expect(screenOfChar(stage, charOf(4)!, charOf, 2)).toBe(1);
  });
});

describe("bookTicks", () => {
  // Paragraphs start at words 0, 2, 10, 18, 20, 22 and 26 (chars × 10). Four words a screen: words
  // 0-3, 4-7, 8-11, … The paragraph at word 2 starts mid-page and heads screens 1 and 2.
  const starts = [0, 2, 10, 18, 20, 22, 26].map((w) => charOf(w)!);

  it("a bookmark's tick is on the first screen that opens in its paragraph, else the one holding its start", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBe(8));
    // Word 0 opens screen 0. Words 2, 10, 22 and 26 start mid-page: screens 1, 3, 6 and 7 (the
    // last) open in their paragraphs. Words 18-19 and 20-21 open no screen: screens 4 and 5 hold
    // their starts.
    expect(bookTicks(b.stage, starts, starts, charOf, 8)).toEqual([0, 1, 3, 4, 5, 6, 7]);
    // One tick per screen, in order.
    expect(bookTicks(b.stage, [charOf(22)!, charOf(2)!], starts, charOf, 8)).toEqual([1, 6]);
  });

  it("the ticks follow the same rule after a relayout", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBe(8));
    // The screens now open at words 0, 1, 5, 9, 13, …
    restore();
    restore = fakeBookLayout(1);
    b.relayout("b");
    await waitFor(() =>
      expect(bookTicks(b.stage, starts, starts, charOf, b.last().screens)).toEqual([
        0, 2, 4, 5, 6, 7, 8,
      ]),
    );
  });

  it("none before the book is laid out", () => {
    const stage = document.createElement("div");
    stage.className = "book";
    expect(bookTicks(stage, [0], [0], charOf, 3)).toEqual([]);
    expect(bookmarkScreens(stage, [0], [0], charOf, 3)).toEqual([]);
  });

  it("bookmarkScreens with nothing to place does not sweep the words", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBe(8));
    const all = vi.spyOn(Element.prototype, "querySelectorAll");
    expect(bookmarkScreens(b.stage, [], starts, charOf, 8)).toEqual([]);
    expect(all.mock.calls.filter(([sel]) => sel === WORD)).toEqual([]);
    all.mockRestore();
  });

  it("bookmarkScreens gives each bookmark its screen by the same rule, in the order asked", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBe(8));
    const asked = [26, 2, 18, 0, 22, 10, 20].map((w) => charOf(w)!);
    const screens = bookmarkScreens(b.stage, asked, starts, charOf, 8);
    expect(screens).toEqual([7, 1, 4, 0, 6, 3, 5]);
    // The ticks are these screens, once each and in order.
    expect([...new Set(screens)].sort((x, y) => x - y)).toEqual(
      bookTicks(b.stage, asked, starts, charOf, 8),
    );
  });
});
