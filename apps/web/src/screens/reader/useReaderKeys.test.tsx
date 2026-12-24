/** One order for Esc and Back (K16, RD-56): both read the same list, and close one thing at a time. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { LONG_PRESS_MS } from "../../platform/useLongPress.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { closeTopmost, pushBack, systemBack } from "../../shell/backStack.js";
import { fakeFlowLayout, LINE } from "./fakeFlowLayout.js";
import { FADE_PX } from "./ScrollFlow.js";
import { type ReaderLayer, useReaderKeys } from "./useReaderKeys.js";

const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
const back = () => act(() => void closeTopmost());
const KEYS: [string, () => unknown][] = [
  ["Esc", esc],
  ["Back", back],
];

describe("useReaderKeys: the list of layers", () => {
  const ORDER = [
    "simplify",
    "note",
    "translate",
    "selection",
    "contents",
    "card",
    "grammar",
    "focus",
  ];
  const closed: string[] = [];
  function Reader({ open }: { open: string[] }) {
    const [now, setNow] = useState(open);
    const layers = ORDER.map((id) => ({
      id: id as ReaderLayer["id"],
      open: now.includes(id),
      close: () => {
        closed.push(id);
        setNow((all) => all.filter((x) => x !== id));
      },
    }));
    const none = () => {};
    useReaderKeys({
      layers,
      onSize: none,
      onFocusMode: none,
      onBookmark: none,
      onShortcuts: none,
      onSearch: none,
      onStep: none,
    });
    return <input type="search" defaultValue="trein" />;
  }
  beforeEach(() => void (closed.length = 0));

  it.each(KEYS)("each %s closes one layer, in the order", (_, press) => {
    render(<Reader open={ORDER} />);
    for (let n = 1; n <= ORDER.length; n++) {
      press();
      expect(closed).toEqual(ORDER.slice(0, n));
    }
    press();
    expect(closed).toEqual(ORDER);
  });

  it("Esc held down closes one layer, and nothing else hears the rest", () => {
    render(<Reader open={ORDER} />);
    esc();
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    for (let n = 0; n < 3; n++) fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    document.removeEventListener("keydown", heard);
    expect(closed).toEqual(ORDER.slice(0, 1));
    expect(heard).not.toHaveBeenCalled();
    esc();
    expect(closed).toEqual(ORDER.slice(0, 2));
  });

  it("with nothing open Back is not taken, and Esc is left alone", () => {
    render(<Reader open={[]} />);
    expect(closeTopmost()).toBe(false);
    expect(esc()).toBe(true);
  });

  it("what opened over the reader later takes both keys first", () => {
    render(<Reader open={["contents"]} />);
    const over = vi.fn();
    const gone = pushBack(over);
    esc();
    expect(closed).toEqual([]);
    back();
    expect(over).toHaveBeenCalledTimes(1);
    gone();
    esc();
    expect(closed).toEqual(["contents"]);
  });

  it("a filled search field and a word being composed keep their Esc", () => {
    render(<Reader open={["contents"]} />);
    act(() => screen.getByRole("searchbox").focus());
    esc();
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    expect(closed).toEqual([]);
  });
});

describe("the reader: Esc and Back", () => {
  const TEXT = "t-utrecht";
  let restoreLayout = () => {};
  beforeAll(async () => {
    configure({ asyncUtilTimeout: 5000 });
    await import("../ReaderPage.js");
  }, 30_000);
  vi.setConfig({ testTimeout: 20_000 });
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    // Wide enough for Contents, the text and the card side by side.
    vi.stubGlobal("innerWidth", 1440);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1400);
  });
  afterEach(() => {
    restoreLayout();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const word = (text: string) =>
    [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
      (e) => e.textContent === text,
    )!;
  function ptr(type: string, y: number) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: y });
    Object.defineProperty(e, "pointerId", { value: 1 });
    Object.defineProperty(e, "isPrimary", { value: true });
    Object.defineProperty(e, "pointerType", { value: "touch" });
    return e;
  }
  async function holdOn(el: HTMLElement) {
    const y = FADE_PX + Number(el.dataset["i"]) * LINE + LINE / 2;
    act(() => void el.dispatchEvent(ptr("pointerdown", y)));
    await act(() => new Promise<void>((r) => setTimeout(r, LONG_PRESS_MS + 60)));
    act(() => void el.dispatchEvent(ptr("pointerup", y)));
    act(() => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  }
  async function open(wrap: (s: AppServices) => AppServices = (s) => s) {
    const history = createMemoryHistory({ initialEntries: ["/library", `/read/${TEXT}`] });
    const services = createMockServices({ latencyMs: 0, demoLibrary: true });
    render(<App services={wrap(services)} history={history} />);
    await waitFor(() => expect(word("zus")).toBeTruthy());
    return { history, services };
  }
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const is = {
    note: () => screen.queryByRole("textbox", { name: "Note" }) !== null,
    selection: () => screen.queryByRole("dialog", { name: "Selection" }) !== null,
    contents: () => document.querySelector(".contents-panel")!.hasAttribute("data-open"),
    card: () => document.querySelector(".shell")!.getAttribute("data-inspector") === "open",
    grammar: () => screen.queryByRole("group", { name: "Show grammar" }) !== null,
    focus: () => document.documentElement.hasAttribute("data-reading-focus"),
  };
  const shown = () => (Object.keys(is) as (keyof typeof is)[]).filter((k) => is[k]());

  it.each(KEYS)("all open: each %s closes one, and the text is left last", async (_, press) => {
    const { history } = await open();
    await userEvent.click(button("More reading options"));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }));
    await userEvent.click((await screen.findAllByRole("option"))[0]!);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: "f" });
    await userEvent.click(word("zus"));
    await userEvent.keyboard("{Tab}");
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.keyDown(document.body, { key: "/" });
    await waitFor(() => expect(is.contents()).toBe(true));
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    const all = ["note", "selection", "contents", "card", "grammar", "focus"];
    await waitFor(() => expect(shown()).toEqual(all));
    for (let n = 1; n <= all.length; n++) {
      press();
      await waitFor(() => expect(shown()).toEqual(all.slice(n)));
    }
    expect(history.location.pathname).toBe(`/read/${TEXT}`);
    const toTab = vi.fn();
    const nav = { toTab, exit: vi.fn(), up: vi.fn() };
    expect(systemBack(history.location.pathname, nav)).toBe("tab");
  });

  it.each(KEYS)(
    "a word opened from the card: %s goes one word back, then closes",
    async (_, press) => {
      await open((s) => ({
        ...s,
        wordEntry: async (w) => ({
          word: w,
          entries: [
            { pos: "noun", article: null, glosses: [w], family: w === "zus" ? ["trein"] : [] },
          ],
        }),
      }));
      await userEvent.click(word("zus"));
      const head = () => document.querySelector(".inspector-panel .k-wc-pane:not([inert]) h2");
      await waitFor(() => expect(head()).not.toBeNull());
      const first = head()!.textContent;
      const panel = within(document.querySelector<HTMLElement>(".inspector-panel")!);
      await userEvent.click(await panel.findByRole("button", { name: "trein" }));
      await waitFor(() => expect(head()!.textContent).not.toBe(first));
      press();
      await waitFor(() => expect(head()!.textContent).toBe(first));
      expect(is.card()).toBe(true);
      press();
      await waitFor(() => expect(is.card()).toBe(false));
      expect(word("zus")).toHaveFocus();
    },
  );

  it.each(KEYS)("a note with text in it is not lost without Cancel: %s", async (_, press) => {
    await open();
    await holdOn(word("Utrecht"));
    const noteButton = async () =>
      within(await screen.findByRole("dialog", { name: "Selection" })).getByRole("button", {
        name: "Note",
      });
    await userEvent.click(await noteButton());
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Een stad");
    press();
    await waitFor(() => expect(is.note()).toBe(false));
    expect(await noteButton()).toHaveFocus();
    press();
    await waitFor(() => expect(is.selection()).toBe(false));
    expect(word("Utrecht")).toHaveFocus();
    await holdOn(word("Utrecht"));
    await userEvent.click(await noteButton());
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Een stad");
  });

  it.each(KEYS)(
    "Translate closes before its bar with %s, and its button has the focus",
    async (_, press) => {
      await open();
      await holdOn(word("zus"));
      const bar = await screen.findByRole("dialog", { name: "Selection" });
      const translate = within(bar).getByRole("button", { name: "Translate" });
      await userEvent.click(translate);
      await userEvent.click(await within(bar).findByRole("button", { name: "sister" }));
      press();
      await waitFor(() => expect(document.querySelector(".tr-pane")).toBeNull());
      expect(translate).toHaveFocus();
      press();
      await waitFor(() => expect(is.selection()).toBe(false));
    },
  );

  it.each(KEYS)(
    "Show grammar closed with %s from its own bar gives the focus to the menu's button",
    async (_, press) => {
      await open();
      await userEvent.click(button("More reading options"));
      await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }));
      await userEvent.click((await screen.findAllByRole("option"))[0]!);
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      act(() => button("Stop showing grammar (Esc)").focus());
      press();
      await waitFor(() => expect(is.grammar()).toBe(false));
      expect(button("More reading options")).toHaveFocus();
    },
  );

  it.each(KEYS)(
    "a menu over the reader closes first with %s, and the card stays",
    async (_, press) => {
      await open();
      await userEvent.click(word("zus"));
      await waitFor(() => expect(is.card()).toBe(true));
      await userEvent.click(button("More reading options"));
      await screen.findByRole("menu");
      press();
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(is.card()).toBe(true);
      press();
      await waitFor(() => expect(is.card()).toBe(false));
    },
  );

  it("Back closes Contents and keeps the search", async () => {
    await open();
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search this text" }), "trein");
    back();
    await waitFor(() => expect(is.contents()).toBe(false));
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    expect(screen.getByRole("searchbox", { name: "Search this text" })).toHaveValue("trein");
  });

  it("each thing opened and closed three times leaves nothing for Back to close", async () => {
    const { history } = await open();
    const entries = history.length;
    for (let n = 0; n < 3; n++) {
      await userEvent.click(word("zus"));
      await waitFor(() => expect(is.card()).toBe(true));
      back();
      await waitFor(() => expect(is.card()).toBe(false));
      await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
      back();
      await waitFor(() => expect(is.contents()).toBe(false));
      await holdOn(word("Utrecht"));
      await screen.findByRole("dialog", { name: "Selection" });
      back();
      await waitFor(() => expect(is.selection()).toBe(false));
    }
    expect(closeTopmost()).toBe(false);
    expect(history.length).toBe(entries);
  });
});
