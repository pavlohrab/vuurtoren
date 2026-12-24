/**
 * The Contents panel: the headings and the bookmarks of a text, where the reader is, the pages in
 * Book, and the jump.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import type { ComponentProps } from "react";
import { useReaderKeys } from "../useReaderKeys.js";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import type { BookHandle } from "../BookPages.js";
import type { ScrollHandle } from "../ScrollFlow.js";
import {
  cutAgain,
  fakeBookLayout,
  fakeFlowLayout,
  flowScroller,
  flowWord,
  LINE,
  scrollToWord,
} from "../fakeFlowLayout.js";
import { ContentsPanel } from "./ContentsPanel.js";
import { ContentsTab } from "./ContentsTab.js";
import { HighlightsTab } from "./HighlightsTab.js";
import { useJump } from "./useJump.js";

const SLOW = { timeout: 4000 };

const OUTLINE: OutlineEntry[] = [
  { level: 1, text: "Deel een", char: 10 },
  { level: 2, text: "De reis", char: 20 },
  { level: 3, text: "Op het perron", char: 60 },
  { level: 2, text: "Het station", char: 100 },
];

const mark = (start: number, quote: string): Annotation => ({
  annId: `b${start}`,
  textId: "t",
  kind: "bookmark",
  start,
  end: start,
  segment: 0,
  quote,
  createdAt: start,
});

function tab(props: Partial<React.ComponentProps<typeof ContentsTab>> = {}) {
  const onJump = vi.fn();
  const onRemoveBookmark = vi.fn();
  render(
    <ContentsTab
      outline={OUTLINE}
      bookmarks={[]}
      current={null}
      lang="nl"
      onJump={onJump}
      onRemoveBookmark={onRemoveBookmark}
      {...props}
    />,
  );
  return { onJump, onRemoveBookmark };
}

const rows = () =>
  [...document.querySelectorAll<HTMLElement>(".contents-row, .contents-bm")].map((r) =>
    r.classList.contains("contents-bm")
      ? `bookmark ${r.querySelector(".contents-bm-text")!.textContent}`
      : `${r.dataset["level"]} ${r.querySelector(".contents-row-text")!.textContent}`,
  );

describe("ContentsTab", () => {
  it("lists the headings by level and marks the current one", () => {
    tab({ current: OUTLINE[2]! });
    expect(rows()).toEqual(["1 Deel een", "2 De reis", "3 Op het perron", "2 Het station"]);
    const here = screen.getByRole("button", { name: /Op het perron/ });
    expect(here).toHaveAttribute("aria-current", "location");
    expect(within(here).getByText("You are here")).toBeInTheDocument();
    expect(screen.getAllByText("You are here")).toHaveLength(1);
  });

  it("a tap on a heading jumps to it", async () => {
    const { onJump } = tab();
    await userEvent.click(screen.getByRole("button", { name: /Het station/ }));
    expect(onJump).toHaveBeenCalledWith(100);
  });

  it("shows pages only when it is given them, and none on the current row", () => {
    tab({ current: OUTLINE[0]!, pageOf: (c) => Math.floor(c / 20) + 1 });
    expect([...document.querySelectorAll(".contents-page")].map((p) => p.textContent)).toEqual([
      "Page 2",
      "Page 4",
      "Page 6",
    ]);
  });

  it("no pages without pageOf (Scroll)", () => {
    tab();
    expect(document.querySelector(".contents-page")).toBeNull();
  });

  it("lists bookmarks in text order under their heading, before the first one at the top", async () => {
    const { onJump, onRemoveBookmark } = tab({
      bookmarks: [mark(110, "Het station is groot"), mark(5, "Het begin"), mark(70, "Op het")],
      pageOf: (c) => (c === 110 ? 12 : 1),
    });
    expect(rows()).toEqual([
      "bookmark Het begin",
      "1 Deel een",
      "2 De reis",
      "3 Op het perron",
      "bookmark Op het",
      "2 Het station",
      "bookmark Het station is groot",
    ]);
    const last = document.querySelectorAll<HTMLElement>(".contents-bm")[2]!;
    expect(within(last).getByText("Page 12")).toBeInTheDocument();
    await userEvent.click(within(last).getByText("Het station is groot"));
    expect(onJump).toHaveBeenCalledWith(110);
    const remove = within(last).getByRole("button", {
      name: "Remove the bookmark at Het station is groot",
    });
    // A plain button: it removes, it is not a toggle.
    expect(remove).not.toHaveAttribute("aria-pressed");
    await userEvent.click(remove);
    expect(onRemoveBookmark).toHaveBeenCalledWith(expect.objectContaining({ annId: "b110" }));
    // Removing is not a jump.
    expect(onJump).toHaveBeenCalledTimes(1);
  });

  it("each remove button is named by its bookmark's first words", () => {
    tab({
      bookmarks: [
        mark(70, "Op het perron staan veel mensen te wachten op de trein"),
        mark(110, "Op het perron"),
      ],
    });
    const names = within(document.querySelector<HTMLElement>(".contents-tab")!)
      .getAllByRole("button", { name: /^Remove the bookmark/ })
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Remove the bookmark at Op het perron staan veel mensen",
      "Remove the bookmark at Op het perron",
    ]);
  });

  it("headings and quotes are in the text's language", () => {
    tab({ lang: "fr", bookmarks: [mark(70, "Sur le quai")] });
    for (const el of document.querySelectorAll(".contents-row-text, .contents-bm-text"))
      expect(el).toHaveAttribute("lang", "fr");
  });

  it("removing a bookmark moves the focus to the next row, else the one before", async () => {
    const view = tab({ bookmarks: [mark(70, "Op het"), mark(110, "Het station is groot")] });
    const [first, second] = screen.getAllByRole("button", { name: /^Remove the bookmark/ });
    act(() => first!.focus());
    await userEvent.keyboard("{Enter}");
    expect(view.onRemoveBookmark).toHaveBeenCalledWith(expect.objectContaining({ annId: "b70" }));
    // The next row after the bookmark: the heading Het station.
    expect(screen.getByRole("button", { name: /^Het station$/ })).toHaveFocus();
    act(() => second!.focus());
    await userEvent.keyboard("{Enter}");
    // The last row of all: the row before it.
    expect(screen.getByRole("button", { name: /^Het station$/ })).toHaveFocus();
  });

  it("removing the only row moves the focus to the list", async () => {
    const onRemoveBookmark = vi.fn();
    render(
      <div role="tabpanel" tabIndex={0}>
        <ContentsTab
          outline={[]}
          bookmarks={[mark(5, "Het begin")]}
          current={null}
          lang="nl"
          onJump={() => {}}
          onRemoveBookmark={onRemoveBookmark}
        />
      </div>,
    );
    act(() => screen.getByRole("button", { name: /^Remove the bookmark/ }).focus());
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("tabpanel")).toHaveFocus();
  });

  it("headings of one level stand as a first level, and only the current one is bold", () => {
    const flat = OUTLINE.map((h) => ({ ...h, level: 2 as const }));
    tab({ outline: flat, bookmarks: [mark(70, "Op het")] });
    const rows = document.querySelectorAll<HTMLElement>(".contents-row, .contents-bm");
    expect([...rows].map((r) => r.dataset["level"])).toEqual(["1", "1", "1", "1", "1"]);
    expect(document.querySelector(".contents-tab")).toHaveAttribute("data-flat", "");
    cleanup();
    tab();
    expect(document.querySelector(".contents-tab")).not.toHaveAttribute("data-flat");
  });

  it("a bookmark takes its heading's level; before the first one and without headings, 1", () => {
    tab({ bookmarks: [mark(5, "Het begin"), mark(70, "Op het"), mark(110, "Het station")] });
    const levels = () =>
      [...document.querySelectorAll<HTMLElement>(".contents-bm")].map((r) => r.dataset["level"]);
    expect(levels()).toEqual(["1", "3", "2"]);
    cleanup();
    tab({ outline: [], bookmarks: [mark(5, "Het begin")] });
    expect(levels()).toEqual(["1"]);
  });

  it("no headings and no bookmarks: one line says so", () => {
    tab({ outline: [] });
    expect(screen.getByText("This text has no headings or bookmarks.")).toBeInTheDocument();
    expect(rows()).toEqual([]);
  });

  it("bookmarks without headings are listed, with no empty line", () => {
    tab({ outline: [], bookmarks: [mark(5, "Het begin")] });
    expect(rows()).toEqual(["bookmark Het begin"]);
    expect(screen.queryByText("This text has no headings or bookmarks.")).toBeNull();
  });
});

describe("the rows of the new look", () => {
  it("a Hebrew title and note run from the right", () => {
    const outline: OutlineEntry[] = [{ level: 1, text: "שלום", char: 10 }];
    tab({ outline, bookmarks: [mark(20, "בוקר טוב")] });
    expect(screen.getByText("שלום")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("בוקר טוב")).toHaveAttribute("dir", "auto");
    render(
      <HighlightsTab
        outline={outline}
        highlights={[{ ...mark(12, "תודה"), kind: "highlight", end: 16, note: "הערה" }]}
        content={"0123456789  תודה"}
        lang="nl"
        onJump={() => {}}
      />,
    );
    expect(screen.getByText("תודה").closest(".hl-quote")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("הערה")).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("heading", { name: "שלום" })).toHaveAttribute("dir", "auto");
  });

  it("the count is on the tab", () => {
    render(
      <ContentsPanel
        open
        onClose={() => {}}
        tabs={[
          { id: "contents", label: "Contents", panel: null },
          { id: "highlights", label: "Highlights", count: 5, panel: null },
        ]}
      />,
    );
    expect(screen.getByRole("tab", { name: "Highlights 5" })).toBeInTheDocument();
  });
});

/** The panel with the reader's Esc, which closes it. */
function InReader(p: ComponentProps<typeof ContentsPanel>) {
  const none = () => {};
  useReaderKeys({
    layers: [{ id: "contents", open: p.open, close: p.onClose }],
    onSize: none,
    onFocusMode: none,
    onBookmark: none,
    onShortcuts: none,
    onSearch: none,
    onStep: none,
  });
  return <ContentsPanel {...p} />;
}

describe("ContentsPanel", () => {
  const two = [
    { id: "contents" as const, label: "Contents", panel: <p>The headings</p> },
    { id: "highlights" as const, label: "Highlights", panel: <p>The highlights</p> },
  ];

  it("the tabs take the arrow keys", async () => {
    render(<ContentsPanel open onClose={() => {}} tabs={two} />);
    const first = screen.getByRole("tab", { name: "Contents" });
    expect(screen.getByText("The headings")).toBeVisible();
    act(() => first.focus());
    await userEvent.keyboard("{ArrowRight}");
    const second = screen.getByRole("tab", { name: "Highlights" });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("The highlights")).toBeVisible();
    await userEvent.keyboard("{ArrowLeft}");
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("closed, it is out of reach; Escape and the close button close it", async () => {
    const onClose = vi.fn();
    const view = render(<InReader open={false} onClose={onClose} tabs={two} />);
    const panel = screen.getByRole("complementary", { hidden: true });
    expect(panel).not.toHaveAttribute("data-open");
    expect(panel).toHaveAttribute("inert");
    expect(panel).toHaveAttribute("aria-hidden", "true");
    view.rerender(<InReader open onClose={onClose} tabs={two} />);
    expect(panel).toHaveAttribute("data-open");
    expect(panel).not.toHaveAttribute("inert");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Contents" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Close Contents" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  describe("Undo in the toast behind the phone's sheet", () => {
    /** The toasts' viewport, as Radix has it: it takes the focus on F8. */
    function toast() {
      const view = document.createElement("ol");
      view.className = "k-toast-viewport";
      view.tabIndex = -1;
      view.innerHTML = `<li tabindex="0">You removed the bookmark.<button>Undo</button></li>`;
      document.body.append(view);
      return view;
    }
    let view: HTMLElement;
    afterEach(() => view.remove());
    const inPanel = () => !!document.activeElement?.closest("#reader-contents");

    it("Tab moves through the toast, and from its end back into the panel", async () => {
      view = toast();
      render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      view.focus();
      await userEvent.tab();
      expect(view.querySelector("li")).toHaveFocus();
      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
      await userEvent.tab();
      expect(inPanel()).toBe(true);
    });

    it("Shift+Tab from the toast's start goes back into the panel; Esc closes the panel", async () => {
      view = toast();
      const onClose = vi.fn();
      render(<InReader open modal onClose={onClose} tabs={two} />);
      screen.getByRole("button", { name: "Undo" }).focus();
      await userEvent.tab({ shift: true });
      expect(view.querySelector("li")).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(inPanel()).toBe(true);
      view.focus();
      await userEvent.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("the phone sheet and the keyboard", () => {
    /** A visual viewport, as a WebView reports it with the keyboard up. */
    function viewport(height: number, offsetTop = 0) {
      const vv = Object.assign(new EventTarget(), { height, offsetTop });
      vi.stubGlobal("visualViewport", vv);
      vi.stubGlobal("innerHeight", 760);
      return vv;
    }
    const sheet = () => document.getElementById("reader-contents")!;
    const vars = () => ({
      h: sheet().style.getPropertyValue("--contents-vv-h"),
      kb: sheet().style.getPropertyValue("--contents-kb"),
    });
    afterEach(() => vi.unstubAllGlobals());

    it("ends above the keyboard: its room follows the visual viewport as it changes", () => {
      const vv = viewport(760);
      render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      expect(vars()).toEqual({ h: "760px", kb: "0px" });
      // The keyboard comes up over the bottom 320 px.
      act(() => {
        Object.assign(vv, { height: 440 });
        vv.dispatchEvent(new Event("resize"));
      });
      expect(vars()).toEqual({ h: "440px", kb: "320px" });
      // Panned up by 40 px: the keyboard covers what is under the visual viewport's bottom.
      act(() => {
        Object.assign(vv, { offsetTop: 40 });
        vv.dispatchEvent(new Event("scroll"));
      });
      expect(vars()).toEqual({ h: "440px", kb: "280px" });
    });

    it("closed, or on a computer, it leaves its size to the stylesheet", () => {
      viewport(440);
      const view = render(<ContentsPanel open={false} modal onClose={() => {}} tabs={two} />);
      expect(vars()).toEqual({ h: "", kb: "" });
      view.rerender(<ContentsPanel open modal={false} onClose={() => {}} tabs={two} />);
      expect(vars()).toEqual({ h: "", kb: "" });
      view.rerender(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      expect(vars().kb).toBe("320px");
      view.rerender(<ContentsPanel open={false} modal onClose={() => {}} tabs={two} />);
      fireEvent.transitionEnd(sheet(), { propertyName: "transform" });
      expect(vars()).toEqual({ h: "", kb: "" });
    });

    it("closed, it keeps its size and follows the keyboard until it has slid down", () => {
      const vv = viewport(440);
      const view = render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      view.rerender(<ContentsPanel open={false} modal onClose={() => {}} tabs={two} />);
      expect(vars()).toEqual({ h: "440px", kb: "320px" });
      // The keyboard goes down while the sheet slides.
      act(() => {
        Object.assign(vv, { height: 760 });
        vv.dispatchEvent(new Event("resize"));
      });
      expect(vars()).toEqual({ h: "760px", kb: "0px" });
      // A child's transition is not the sheet's.
      fireEvent.transitionEnd(sheet().querySelector(".contents-in")!, {
        propertyName: "transform",
      });
      expect(vars().h).toBe("760px");
      fireEvent.transitionEnd(sheet(), { propertyName: "transform" });
      expect(vars()).toEqual({ h: "", kb: "" });
    });

    it("closed with no slide (reduced motion), it lets go of its size soon after", () => {
      vi.useFakeTimers();
      try {
        viewport(440);
        const view = render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
        view.rerender(<ContentsPanel open={false} modal onClose={() => {}} tabs={two} />);
        expect(vars().kb).toBe("320px");
        act(() => vi.advanceTimersByTime(1000));
        expect(vars()).toEqual({ h: "", kb: "" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("opened again while it slides down, it keeps following the keyboard", () => {
      const vv = viewport(440);
      const view = render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      view.rerender(<ContentsPanel open={false} modal onClose={() => {}} tabs={two} />);
      view.rerender(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      // The first close's end does not take the size from the open sheet.
      fireEvent.transitionEnd(sheet(), { propertyName: "transform" });
      expect(vars().kb).toBe("320px");
      act(() => {
        Object.assign(vv, { height: 400 });
        vv.dispatchEvent(new Event("resize"));
      });
      expect(vars()).toEqual({ h: "400px", kb: "360px" });
    });

    it("upright, it says when the keyboard is open, however the WebView makes room", () => {
      const vv = viewport(760);
      vi.stubGlobal("innerWidth", 360);
      render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      const up = () => sheet().hasAttribute("data-kb");
      const room = (height: number, inner = 760) =>
        act(() => {
          vi.stubGlobal("innerHeight", inner);
          Object.assign(vv, { height });
          vv.dispatchEvent(new Event("resize"));
        });
      expect(up()).toBe(false);
      // Over the page.
      room(440);
      expect(up()).toBe(true);
      room(760);
      expect(up()).toBe(false);
      // The window shrinks with it.
      room(440, 440);
      expect(up()).toBe(true);
      // A browser's own bar coming back is no keyboard.
      room(700, 700);
      expect(up()).toBe(false);
    });

    it("on its side it says nothing of the keyboard", () => {
      const vv = viewport(390);
      vi.stubGlobal("innerWidth", 844);
      vi.stubGlobal("innerHeight", 390);
      render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      act(() => {
        Object.assign(vv, { height: 180 });
        vv.dispatchEvent(new Event("resize"));
      });
      expect(sheet()).not.toHaveAttribute("data-kb");
    });

    it("without a visual viewport, nothing is set", () => {
      vi.stubGlobal("visualViewport", undefined);
      render(<ContentsPanel open modal onClose={() => {}} tabs={two} />);
      expect(vars()).toEqual({ h: "", kb: "" });
    });
  });
});

describe("useJump", () => {
  const charOf = (i: number) => (i < 8 ? i * 10 : undefined);
  /** A laid-out book: two words a screen, 400 px a screen. */
  function stage() {
    const page = document.createElement("div");
    page.innerHTML = `<div class="book"><div class="book-inner"><div class="book-flow">${Array.from(
      { length: 8 },
      (_, i) => `<p><span class="k-tok" data-i="${i}">w</span></p>`,
    ).join("")}</div></div></div>`;
    document.body.append(page);
    const book = page.querySelector<HTMLElement>(".book")!;
    book.style.setProperty("--book-per", "1");
    book.style.setProperty("--book-col", "360px");
    book.style.setProperty("--book-gap", "40px");
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const i = this.dataset["i"];
      const left = i === undefined ? 0 : Math.floor(Number(i) / 2) * 400;
      return { left, right: left + 10, top: 0, bottom: 10, width: 10, height: 10 } as DOMRect;
    };
    restore = () => {
      Element.prototype.getBoundingClientRect = rect;
      page.remove();
    };
    return page;
  }
  let restore = () => {};
  afterEach(() => {
    restore();
    vi.unstubAllGlobals();
  });

  function hook(mode: "book" | "scroll", paragraphs: number[]) {
    const book = { turn: vi.fn(), go: vi.fn((): boolean => true) };
    const scroll = { step: vi.fn(), goTo: vi.fn((c: number) => c !== 0) };
    const bookRef = createRef<BookHandle>() as { current: BookHandle | null };
    const scrollRef = createRef<ScrollHandle>() as { current: ScrollHandle | null };
    bookRef.current = book;
    scrollRef.current = scroll;
    const page = stage();
    const stageRef = { current: page };
    const onHere = vi.fn();
    const { result } = renderHook(() =>
      useJump(mode, bookRef, scrollRef, stageRef, {
        charOf,
        screens: 4,
        screen: 0,
        paragraphs,
        onHere,
      }),
    );
    return { jump: result.current, book, scroll, page, onHere };
  }

  it("Book: goes to the screen that holds the word", () => {
    const { jump, book, scroll } = hook("book", [0]);
    let moved = false;
    act(() => {
      moved = jump(50);
    });
    expect(book.go).toHaveBeenCalledWith(2);
    expect(scroll.goTo).not.toHaveBeenCalled();
    expect(moved).toBe(true);
  });

  it("Book: a jump the book does not take (a turn in flight) does not move", () => {
    const { jump, book } = hook("book", [0]);
    book.go.mockReturnValue(false);
    let moved = true;
    act(() => {
      moved = jump(50);
    });
    expect(book.go).toHaveBeenCalledWith(2);
    expect(moved).toBe(false);
  });

  it("Book: only a target on the screen on show is here; a refused jump is not", () => {
    const refused = hook("book", [0]);
    refused.book.go.mockReturnValue(false);
    act(() => void refused.jump(50));
    expect(refused.onHere).not.toHaveBeenCalled();
    restore();
    const shown = hook("book", [0]);
    act(() => void shown.jump(10));
    expect(shown.onHere).toHaveBeenCalledTimes(1);
  });

  it("Book: a jump to the screen on show does not move", () => {
    const { jump, book } = hook("book", [0]);
    let moved = true;
    act(() => {
      moved = jump(10);
    });
    expect(moved).toBe(false);
    expect(book.go).not.toHaveBeenCalled();
  });

  it("Book: a paragraph's start goes to its bookmark page, the one its row and tick show", () => {
    // The paragraph starts at word 3, the second word of screen 1, and runs on to word 6: screen 2
    // opens in it.
    const { jump, book } = hook("book", [0, 30, 70]);
    act(() => jump(30));
    expect(book.go).toHaveBeenCalledWith(2);
  });

  it("Book: a jump to a word (a highlight) at a paragraph's start goes to the screen that holds it", () => {
    const { jump, book } = hook("book", [0, 30, 70]);
    act(() => jump(30, { word: true }));
    expect(book.go).toHaveBeenCalledWith(1);
  });

  it("Scroll: the flow scrolls the word to the top", () => {
    const { jump, book, scroll } = hook("scroll", [0]);
    let moved = false;
    act(() => {
      moved = jump(50);
    });
    expect(scroll.goTo).toHaveBeenCalledWith(50);
    expect(book.go).not.toHaveBeenCalled();
    expect(moved).toBe(true);
    act(() => {
      moved = jump(0);
    });
    expect(moved).toBe(false);
  });

  it("Scroll: a jump to a word (a highlight, a search result) puts it 30% down; a heading stays at the top", () => {
    const { jump, scroll } = hook("scroll", [0]);
    act(() => void jump(50, { word: true }));
    expect(scroll.goTo).toHaveBeenLastCalledWith(50, { down: 0.3 });
    act(() => void jump(30));
    expect(scroll.goTo).toHaveBeenLastCalledWith(30);
  });

  it("the section flashes, and not under reduced motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q }));
    const { jump, page } = hook("scroll", [0]);
    act(() => jump(50));
    const p = page.querySelector('[data-i="5"]')!.closest("p")!;
    expect(p).toHaveClass("reader-flash");
    fireEvent.animationEnd(p);
    expect(p).not.toHaveClass("reader-flash");

    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q }));
    act(() => jump(50));
    expect(p).not.toHaveClass("reader-flash");
  });
});

describe("Contents in the reader", () => {
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  let restoreLayout = () => {};
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    restoreLayout();
    restoreLayout = () => {};
  });

  // Learning evidence (WordLookedUp, ClozeAnswered, WordStateSet) and annotation events. A jump
  // past a page records it as read, as a scrub or a scroll does (finishSegment): that is not here.
  const EVIDENCE = [
    "recordLookup",
    "recordClozeAnswer",
    "markKnown",
    "setWordState",
    "addAnnotation",
    "removeAnnotation",
    "restoreAnnotation",
    "setAnnotationNote",
    "setAnnotationColor",
  ];
  /** Services that note every call by name. */
  const noting = (calls: string[]) => (s: AppServices) =>
    new Proxy(s, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          calls.push(String(key));
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  function open(path: string, wrap: (s: AppServices) => AppServices = (s) => s) {
    const services = wrap(createMockServices({ latencyMs: 0, demoLibrary: true }));
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
    return { services };
  }
  const contentsButton = () =>
    // The bar has one for a computer and one for a phone; the stylesheet shows one.
    screen
      .findAllByRole("button", { name: "Contents" }, SLOW)
      .then(() => document.querySelector<HTMLElement>(".rbar-contents--desk")!);
  const panel = () => screen.getByRole("complementary", { name: "Contents" });
  const row = (name: string) => within(panel()).getByRole("button", { name: new RegExp(name) });

  it("on a computer the Contents button stands right after the sidebar button", async () => {
    open("/read/t-trein");
    const button = await contentsButton();
    expect(document.querySelector(".rbar")!.children[1]).toBe(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(panel()).toHaveAttribute("data-open");
  });

  it("lists the text's headings with their levels; the current one follows the place", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    open("/read/t-trein");
    await userEvent.click(await contentsButton());
    expect(rows()).toEqual(["1 De reis", "1 Het station"]);
    expect(row("De reis")).toHaveAttribute("aria-current", "location");
    scrollToWord("druk");
    await waitFor(() => expect(row("Het station")).toHaveAttribute("aria-current", "location"));
    expect(row("De reis")).not.toHaveAttribute("aria-current");
    // Scroll has no pages.
    expect(panel().querySelector(".contents-page")).toBeNull();
  });

  it("Scroll: a tap puts the heading at the top and saves the place, with no evidence and no annotation", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const calls: string[] = [];
    const { services } = open("/read/t-trein", noting(calls));
    await userEvent.click(await contentsButton());
    calls.length = 0;
    await userEvent.click(row("Het station"));
    // The first «Het» of the text is the heading's.
    const heading = flowWord("Het");
    expect(heading.closest(".k-head")).not.toBeNull();
    expect(flowScroller().scrollTop).toBe(Number(heading.dataset["i"]) * LINE);
    // The jump is a move of the reader's: the place is saved.
    await waitFor(
      async () => expect((await services.getReading("t-trein"))?.text.place?.char).toBe(100),
      SLOW,
    );
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
    // On a computer the panel stays open.
    expect(panel()).toHaveAttribute("data-open");
  });

  it("Book: the headings show their pages, and a tap goes to that page", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    const calls: string[] = [];
    open("/read/t-trein", noting(calls));
    await userEvent.click(await contentsButton());
    const pageOf = (name: string) =>
      Number(/Page (\d+)/.exec(row(name).querySelector(".contents-page")?.textContent ?? "")?.[1]);
    // De reis is current, so it shows where you are, not its page.
    expect(within(row("De reis")).getByText("You are here")).toBeInTheDocument();
    await waitFor(() => expect(pageOf("Het station")).toBeGreaterThan(1));
    const target = pageOf("Het station");
    calls.length = 0;
    await userEvent.click(row("Het station"));
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    await waitFor(() => expect(pageLine()).toMatch(new RegExp(`^Page ${target} of`)));
    await waitFor(() => expect(row("Het station")).toHaveAttribute("aria-current", "location"));
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
  });

  it("a text whose outline is [] shows no guessed heading, and the one line", async () => {
    open("/read/t-strand", (s) => ({
      ...s,
      getReading: async (id: string) => {
        const v = await s.getReading(id);
        return v && { ...v, text: { ...v.text, outline: [] } };
      },
    }));
    await userEvent.click(await contentsButton());
    expect(
      within(panel()).getByText("This text has no headings or bookmarks."),
    ).toBeInTheDocument();
    expect(rows()).toEqual([]);
    expect(document.querySelector(".k-head")).toBeNull();
  });

  it("Book: a bookmark row's page is its tick's page, and a tap goes there; a row removes its bookmark", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    // Six paragraphs of 2, 8, 8, 2, 2 and 6 words: four words a screen, so pages 1-7 open on words
    // 0, 4, 8, …, 24. The bookmarked paragraphs open pages 2, 4, 6 and 7.
    const words = ["boom", "huis", "kat", "fiets", "brood", "water"];
    const sizes = [2, 8, 8, 2, 2, 6];
    const content = sizes.map((n, p) => Array<string>(n).fill(words[p]!).join(" ")).join("\n\n");
    const starts = content
      .split("\n\n")
      .map((_, p, all) => all.slice(0, p).reduce((n, x) => n + x.length + 2, 0));
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Zes alinea's",
      content,
      ref: "story:contents",
    });
    for (const p of [1, 2, 4, 5])
      await services.addAnnotation!({
        textId: id,
        kind: "bookmark",
        start: starts[p]!,
        end: starts[p]!,
        segment: 0,
        quote: content.slice(starts[p]!, starts[p]! + 30),
      });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    await userEvent.click(await contentsButton());
    const bmPages = () =>
      [...panel().querySelectorAll(".contents-bm .contents-page")].map((p) =>
        Number(/Page (\d+)/.exec(p.textContent!)![1]),
      );
    await waitFor(() => expect(bmPages()).toEqual([2, 4, 6, 7]), SLOW);
    /** The ticks as pages (from 1), read back from where they sit. */
    const tickPages = () => {
      const of = Number(/of (\d+)/.exec(document.querySelector(".book-left")!.textContent!)![1]);
      return [...document.querySelectorAll<HTMLElement>(".book-scrub-tick")].map((t) => {
        const share = Number(/calc\(([\d.]+)%/.exec(t.style.left)![1]) / 100;
        return Math.round(share * (of - 1)) + 1;
      });
    };
    expect(tickPages()).toEqual(bmPages());

    // The «huis» paragraph starts on page 1 and runs on: its row and its jump are page 2.
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    const huis = panel().querySelectorAll<HTMLElement>(".contents-bm")[0]!;
    await userEvent.click(within(huis).getByText(/^huis/));
    await waitFor(() => expect(pageLine()).toMatch(/^Page 2 of/));

    await userEvent.click(
      within(huis).getByRole("button", { name: /^Remove the bookmark at huis/ }),
    );
    await waitFor(() => expect(bmPages()).toEqual([4, 6, 7]));
    expect(await screen.findByText("You removed the bookmark.")).toBeInTheDocument();
    expect((await services.annotations!(id)).map((a) => a.start)).toEqual(
      [2, 4, 5].map((p) => starts[p]),
    );
  });

  it("a bookmark taken away from its row comes back with Undo", async () => {
    const services = createMockServices({ latencyMs: 0, demoLibrary: true });
    await services.addAnnotation!({
      textId: "t-trein",
      kind: "bookmark",
      start: 0,
      end: 0,
      segment: 0,
      quote: "De trein",
    });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/read/t-trein"] })}
      />,
    );
    await userEvent.click(await contentsButton());
    await userEvent.click(
      await within(panel()).findByRole("button", { name: /^Remove the bookmark/ }),
    );
    expect(await screen.findByText("You removed the bookmark.")).toBeInTheDocument();
    expect(panel().querySelectorAll(".contents-bm")).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(panel().querySelectorAll(".contents-bm")).toHaveLength(1));
    expect((await services.annotations!("t-trein")).map((a) => a.kind)).toEqual(["bookmark"]);
  });

  it("Book: a jump forward records none of the pages it skips; reading on from there records as before", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    // Short paragraphs of ten words, so the text has several pages (segments).
    const words = ["boom", "huis", "kat", "fiets", "brood", "water", "stoel", "tafel"];
    const content = Array.from({ length: 48 }, (_, p) =>
      Array.from({ length: 10 }, (_, w) => words[(p + w) % words.length]).join(" "),
    ).join("\n\n");
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Veel pagina's",
      content,
      ref: "story:jump",
    });
    const plans = (await services.getReading(id))!.plans;
    expect(plans.length).toBeGreaterThanOrEqual(3);
    // The heading: the last paragraph that starts in the second-to-last page.
    const last = plans.length - 1;
    const starts = content
      .split("\n\n")
      .map((_, p, all) => all.slice(0, p).reduce((n, x) => n + x.length + 2, 0));
    const char = starts.filter((c) => c < plans[last]!.segment.charStart).at(-1)!;
    expect(char).toBeGreaterThanOrEqual(plans[last - 1]!.segment.charStart);
    const heading = content.slice(char, content.indexOf("\n", char));
    const finished: number[] = [];
    const wrapped: AppServices = {
      ...services,
      getReading: async (t: string) => {
        const v = await services.getReading(t);
        return v && { ...v, text: { ...v.text, outline: [{ level: 2, text: heading, char }] } };
      },
      finishSegment: async (t, segment, outcome) => {
        finished.push(segment);
        return services.finishSegment(t, segment, outcome);
      },
    };
    render(
      <App services={wrapped} history={createMemoryHistory({ initialEntries: [`/read/${id}`] })} />,
    );
    await userEvent.click(await contentsButton());
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    const before = pageLine();
    await userEvent.click(row(heading.slice(0, 20)));
    await waitFor(() => expect(pageLine()).not.toBe(before));
    // The place is saved in that page, and nothing before it is recorded as read.
    await waitFor(
      async () => expect((await services.getReading(id))?.text.place?.segment).toBe(last - 1),
      SLOW,
    );
    expect(finished).toEqual([]);
    expect((await services.getReading(id))!.text.lastSegment).toBe(0);

    // Reading on into the last page records the page the jump landed in, and only it.
    act(() => document.body.focus());
    for (let k = 0; k < 10 && finished.length === 0; k++) {
      const was = pageLine();
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await waitFor(() => expect(pageLine()).not.toBe(was));
    }
    await waitFor(() => expect(finished).toEqual([last - 1]));
  });

  it("opening Contents puts the focus on the current row; Escape from anywhere closes it and gives the focus back", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    open("/read/t-trein");
    const button = await contentsButton();
    await userEvent.click(button);
    expect(row("De reis")).toHaveFocus();
    // Escape with the focus outside the panel closes it too.
    const aside = document.querySelector(".contents-panel");
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(aside).not.toHaveAttribute("data-open");
    expect(button).toHaveFocus();
    // Escape from inside, and the close button, give the focus back as well.
    await userEvent.click(button);
    await userEvent.keyboard("{Escape}");
    expect(aside).not.toHaveAttribute("data-open");
    expect(button).toHaveFocus();
    await userEvent.click(button);
    await userEvent.click(within(panel()).getByRole("button", { name: "Close Contents" }));
    expect(button).toHaveFocus();
  });

  it("Book: after Contents, a row or the ribbon, the arrow keys turn the page; the mode tabs keep theirs", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    open("/read/t-trein");
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    const arrow = async (key: "ArrowRight" | "ArrowLeft") => {
      const was = pageLine();
      fireEvent.keyDown(document.activeElement!, { key });
      await waitFor(() => expect(pageLine()).not.toBe(was));
    };
    await userEvent.click(await contentsButton());
    await waitFor(() => expect(pageLine()).toMatch(/of ([2-9]|\d\d)/));
    await arrow("ArrowRight");
    await userEvent.click(row("De reis"));
    expect(row("De reis")).toHaveFocus();
    await arrow("ArrowRight");
    const ribbon = document.querySelector<HTMLElement>(".rbar .ribbon")!;
    await userEvent.click(ribbon);
    expect(ribbon).toHaveFocus();
    await arrow("ArrowLeft");
    // A tab uses the arrows itself: the page stays.
    const tab = screen.getByRole("tab", { name: "Read" });
    act(() => tab.focus());
    const was = pageLine();
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(pageLine()).toBe(was);
  });

  it("Book: after a jump to a heading in the middle of a page, that heading is where you are", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    // Twelve one-word paragraphs, four words a screen; Drie starts the second word of page 2.
    const words = ["een", "twee", "boom", "huis", "kat", "drie", "fiets", "brood", "vier", "water"];
    const content = [...words, "stoel", "tafel"].join("\n\n");
    const at = (w: string) => content.indexOf(w);
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Koppen",
      content,
      ref: "story:here",
    });
    const outline: OutlineEntry[] = ["een", "twee", "drie", "vier"].map((w) => ({
      level: 2,
      text: w,
      char: at(w),
    }));
    const wrapped: AppServices = {
      ...services,
      getReading: async (t: string) => {
        const v = await services.getReading(t);
        return v && { ...v, text: { ...v.text, outline } };
      },
    };
    render(
      <App services={wrapped} history={createMemoryHistory({ initialEntries: [`/read/${id}`] })} />,
    );
    await userEvent.click(await contentsButton());
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    await userEvent.click(row("drie"));
    await waitFor(() => expect(pageLine()).toMatch(/^Page 2 of/));
    expect(row("drie")).toHaveAttribute("aria-current", "location");
    expect(row("twee")).not.toHaveAttribute("aria-current");
    // The pages cut again: narrower, wider and as they were. The page has another number each time.
    for (const words of [2, 8, 4]) {
      restoreLayout();
      restoreLayout = fakeBookLayout(0, words);
      cutAgain();
      await act(() => new Promise((r) => setTimeout(r, 60)));
      expect(row("drie"), `${words} words a page`).toHaveAttribute("aria-current", "location");
    }
    // A turn back: the heading of the page's first word again.
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of/));
    await waitFor(() => expect(row("een")).toHaveAttribute("aria-current", "location"));
  });

  it("on a phone the sheet is a modal dialog; a jump puts the focus on the heading in the text, closing gives it back", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
      restoreLayout = fakeFlowLayout();
      open("/read/t-trein");
      await screen.findAllByRole("button", { name: "Contents" }, SLOW);
      const button = document.querySelector<HTMLElement>(".rbar-contents--phone")!;
      await userEvent.click(button);
      const sheet = screen.getByRole("dialog", { name: "Contents" });
      expect(sheet).toHaveAttribute("aria-modal", "true");
      expect(sheet).toHaveAttribute("data-open");
      expect(sheet.contains(document.activeElement)).toBe(true);
      // Behind it, nothing takes the focus.
      expect(document.querySelector(".reader-page")).toHaveAttribute("inert");
      expect(document.querySelector(".rbar")).toHaveAttribute("inert");
      await userEvent.click(within(sheet).getByRole("button", { name: /Het station/ }));
      expect(sheet).not.toHaveAttribute("data-open");
      expect(document.querySelector(".reader-page")).not.toHaveAttribute("inert");
      expect(document.querySelector(".rbar")).not.toHaveAttribute("inert");
      // The jump moved the text and the bars go down with the button: the focus is on the
      // heading jumped to, in the text.
      await waitFor(() =>
        expect(document.activeElement?.closest(".k-head")).toHaveTextContent(/^Het station$/),
      );
      // Closed without a jump, the focus goes back to the button.
      await userEvent.click(button);
      await userEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "Close Contents" }),
      );
      expect(button).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the Contents buttons name the panel they open", async () => {
    open("/read/t-trein");
    await contentsButton();
    const aside = document.querySelector(".contents-panel")!;
    expect(aside.id).not.toBe("");
    for (const b of document.querySelectorAll(".rbar-contents"))
      expect(b).toHaveAttribute("aria-controls", aside.id);
  });

  it("holding B adds one bookmark: the key's repeats do nothing", async () => {
    const calls: string[] = [];
    open("/read/t-trein", noting(calls));
    await contentsButton();
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "b" });
    await waitFor(() =>
      expect(document.querySelector(".rbar .ribbon")).toHaveAttribute("aria-pressed", "true"),
    );
    // Still held, after the bookmark is saved.
    fireEvent.keyDown(document.body, { key: "b", repeat: true });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(calls.filter((c) => c === "addAnnotation" || c === "removeAnnotation")).toEqual([
      "addAnnotation",
    ]);
  });

  it("the text's title is the page's one h1, on a computer and on a phone", async () => {
    open("/read/t-trein");
    await contentsButton();
    const h1 = screen.getAllByRole("heading", { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]).toHaveTextContent(/^Met de trein$/);
    expect(h1[0]).toHaveClass("rbar-title");
  });

  it("the h1 on a phone too", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      open("/read/t-trein");
      await contentsButton();
      const h1 = screen.getAllByRole("heading", { level: 1 });
      expect(h1).toHaveLength(1);
      expect(h1[0]).toHaveTextContent(/^Met de trein$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Scroll: a jump that leaves the same word at the top keeps recording the pages read on", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const words = ["boom", "huis", "kat", "fiets", "brood", "water", "stoel", "tafel"];
    const content = Array.from({ length: 48 }, (_, p) =>
      Array.from({ length: 10 }, (_, w) => words[(p + w) % words.length]).join(" "),
    ).join("\n\n");
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Veel pagina's",
      content,
      ref: "story:still",
    });
    const view = (await services.getReading(id))!;
    // The heading: the paragraph that starts the third page.
    const char = view.plans[2]!.segment.charStart;
    expect(content.slice(char - 2, char)).toBe("\n\n");
    const heading = content.slice(char, content.indexOf("\n", char));
    const finished: number[] = [];
    const wrapped: AppServices = {
      ...services,
      getReading: async (t: string) => {
        const v = await services.getReading(t);
        return v && { ...v, text: { ...v.text, outline: [{ level: 2, text: heading, char }] } };
      },
      finishSegment: async (t, segment, outcome) => {
        finished.push(segment);
        return services.finishSegment(t, segment, outcome);
      },
    };
    render(
      <App services={wrapped} history={createMemoryHistory({ initialEntries: [`/read/${id}`] })} />,
    );
    await userEvent.click(await contentsButton());
    // The heading's first word at the top, 5 px of it under the fade: still the first on screen.
    const first = view.tokens.find((t) => t.start === char)!.i;
    flowScroller().scrollTop = first * LINE + 5;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(row(heading.slice(0, 20))).toHaveAttribute("aria-current"));
    await waitFor(() => expect(finished).toEqual([0, 1]), SLOW);
    // The jump moves the text 5 px; the word at the top stays the same.
    await userEvent.click(row(heading.slice(0, 20)));
    await waitFor(() => expect(flowScroller().scrollTop).toBe(first * LINE));
    await act(() => new Promise((r) => setTimeout(r, 300)));
    // Scrolling there recorded the first two pages.
    expect(finished).toEqual([0, 1]);
    // Reading on into the next page records the third, as without the jump.
    const next = view.tokens.find((t) => t.start >= view.plans[3]!.segment.charStart)!.i;
    flowScroller().scrollTop = next * LINE;
    fireEvent.scroll(flowScroller());
    await waitFor(() => expect(finished).toEqual([0, 1, 2]), SLOW);
  });
});
