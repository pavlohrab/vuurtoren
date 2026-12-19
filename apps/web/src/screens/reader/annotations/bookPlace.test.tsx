/**
 * Book's screens measured from outside BookPages, on the fake phone layout: four words a screen.
 */
import { act, render, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { type BookHandle, type BookScreen, BookPages } from "../BookPages.js";
import { fakeBookLayout } from "../fakeFlowLayout.js";
import { DEFAULT_PREFS } from "../readerPrefs.js";
import { bookTicks, screenOfChar } from "./bookPlace.js";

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
  it("one tick per screen that holds a bookmark, and they move after a relayout", async () => {
    restore = fakeBookLayout();
    const b = renderBook();
    await waitFor(() => expect(b.last().screens).toBeGreaterThan(4));
    // Four words a screen: words 9 and 10 are on screen 2, word 13 on screen 3.
    const marks = [charOf(13)!, charOf(9)!, charOf(10)!];
    expect(bookTicks(b.stage, marks, charOf, b.last().screens)).toEqual([2, 3]);

    // The screens now start at words 0, 1, 5, 9 and 13: each mark is one screen on.
    restore();
    restore = fakeBookLayout(1);
    b.relayout("b");
    await waitFor(() =>
      expect(bookTicks(b.stage, marks, charOf, b.last().screens)).toEqual([3, 4]),
    );
  });

  it("none before the book is laid out", () => {
    const stage = document.createElement("div");
    stage.className = "book";
    expect(bookTicks(stage, [0], charOf, 3)).toEqual([]);
  });
});
