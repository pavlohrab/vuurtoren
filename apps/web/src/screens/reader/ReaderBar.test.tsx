import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { fakeFlowLayout } from "./fakeFlowLayout.js";

beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("../ReaderPage.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });

let restoreLayout: () => void;
beforeEach(() => {
  localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  restoreLayout = fakeFlowLayout();
});
afterEach(() => {
  cleanup();
  restoreLayout();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A window of a phone's width. */
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

async function open(path = "/read/t-utrecht") {
  const history = createMemoryHistory({ initialEntries: [path] });
  const view = render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  await screen.findByRole("heading", { level: 1, name: "Een dag in Utrecht" });
  return { ...view, history };
}

describe("the menu of modes on a phone", () => {
  it("says what each mode does, and marks the one in use", async () => {
    phone();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reading mode: Read" }));
    const menu = await screen.findByRole("radiogroup", { name: "Reading mode" });
    expect(
      within(menu)
        .getAllByRole("radio")
        .map((o) => o.textContent),
    ).toEqual([
      "ReadShows the text with new words marked.",
      "ClozeFill in words you know well.",
      "GlossShows English below the words you may not know.",
      "Side by sideShows Dutch and English sentence by sentence.",
    ]);
    expect(within(menu).getByRole("radio", { checked: true })).toHaveTextContent(/^Read/);
  });

  it("changes the mode and closes", async () => {
    phone();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reading mode: Read" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Cloze/ }));
    expect(screen.getByRole("button", { name: "Reading mode: Cloze" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup", { name: "Reading mode" })).toBeNull(),
    );
  });
});

describe("the whole screen on Android", () => {
  it("a text takes it, and leaving the text gives the system bars back", async () => {
    phone();
    const calls: boolean[] = [];
    vi.stubGlobal("VuurtorenScreen", { setImmersive: (on: boolean) => calls.push(on) });
    const { unmount } = await open();
    await waitFor(() => expect(calls.at(-1)).toBe(true));
    unmount();
    expect(calls.at(-1)).toBe(false);
  });
});

/** What the bar holds, in the order of the page: the names of its buttons, links and tabs. */
const namesIn = (bar: Element) =>
  [...bar.querySelectorAll("a, button, h1")].map(
    (el) => el.getAttribute("aria-label") ?? el.textContent,
  );

describe("the reader's own bar", () => {
  it("no top bar of the shell on a text", async () => {
    await open();
    expect(document.querySelector(".topbar")).toBeNull();
    expect(document.querySelector("#content > .rbar")).not.toBeNull();
  });

  it("has the sidebar button first, then everything in the order on the screen", async () => {
    await open();
    expect(namesIn(document.querySelector(".rbar")!)).toEqual([
      "Collapse the sidebar",
      // One for a computer, and one beside the mode for a phone: the stylesheet shows one.
      "Contents",
      "Back to Library",
      "Een dag in Utrecht",
      "Read",
      "Cloze",
      "Gloss",
      "Side by side",
      "Reading mode: Read",
      "Contents",
      "Focus mode (F)",
      "Reading settings",
      "More reading options",
      "Bookmark this paragraph",
    ]);
  });

  it("collapses the sidebar and expands it", async () => {
    await open();
    const bar = within(document.querySelector<HTMLElement>(".rbar")!);
    fireEvent.click(bar.getByRole("button", { name: "Collapse the sidebar" }));
    expect(document.querySelector(".shell")).toHaveAttribute("data-sidebar", "collapsed");
    fireEvent.click(bar.getByRole("button", { name: "Expand the sidebar" }));
    expect(document.querySelector(".shell")).toHaveAttribute("data-sidebar", "expanded");
  });

  it("the way back is one link, and goes to Library in place of the text", async () => {
    const { history } = await open();
    const back = within(document.querySelector<HTMLElement>(".rbar")!).getByRole("link");
    expect(back).toHaveAccessibleName("Back to Library");
    fireEvent.click(back);
    await waitFor(() => expect(history.location.pathname).toBe("/library"));
    expect(history.length).toBe(1);
  });

  it("⋯ and the bookmark float where the bar's own buttons stand", async () => {
    // The bar's buttons laid out: ⋯ at 900, the bookmark at 946, everything else without a size.
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.closest(".rbar") && this.matches("[aria-label='More reading options']"))
        return new DOMRect(900, 4, 44, 44);
      if (this.closest(".rbar") && this.matches(".ribbon")) return new DOMRect(946, 4, 44, 44);
      return rect.call(this);
    });
    phone();
    await open();
    const float = document.querySelector<HTMLElement>(".book-margin")!;
    await waitFor(() => expect(float).toHaveAttribute("data-placed"));
    expect(float.style.getPropertyValue("--float-more-x")).toBe("900px");
    expect(float.style.getPropertyValue("--float-more-w")).toBe("44px");
    expect(float.style.getPropertyValue("--float-ribbon-x")).toBe("946px");
    vi.restoreAllMocks();
  });

  it("on the end screen the sheet has the way back and the title, the page's one h1", async () => {
    await open("/read/t-utrecht?done=1");
    expect(document.querySelector(".topbar")).toBeNull();
    expect(document.querySelector(".rbar")).toBeNull();
    const title = screen.getAllByRole("heading", { level: 1 });
    expect(title).toHaveLength(1);
    const sheet = document.querySelector<HTMLElement>(".k-psheet")!;
    expect(sheet).toContainElement(title[0]!);
    expect(within(sheet).getByRole("link", { name: "Library" })).toHaveAttribute(
      "href",
      "/library",
    );
  });
});

/** The bars go down, or come back, on a tap beside the words. */
const tapMiddle = () => fireEvent.click(document.querySelector(".scroll-lift")!);
const html = document.documentElement;

describe("the bars down", () => {
  it("the title has the text's language, and ⋯ is Reading controls", async () => {
    phone();
    await open();
    const row = document.querySelector<HTMLElement>(".book-margin")!;
    const title = within(row).getByText("Een dag in Utrecht");
    expect(title).toHaveAttribute("lang", "nl");
    expect(title).toHaveAttribute("dir", "auto");
    expect(within(row).getByRole("button", { name: "Reading controls" })).toBeInTheDocument();
  });

  it("a tap in the middle hides and shows them on a computer too", async () => {
    await open();
    expect(html).not.toHaveAttribute("data-book-bare");
    tapMiddle();
    expect(html).toHaveAttribute("data-book-bare");
    tapMiddle();
    expect(html).not.toHaveAttribute("data-book-bare");
  });

  it("the focus goes from the bar to Reading controls, and with the keyboard back to ⋯", async () => {
    await open();
    screen.getByRole("button", { name: "Reading settings" }).focus();
    tapMiddle();
    const controls = screen.getByRole("button", { name: "Reading controls" });
    expect(controls).toHaveFocus();
    // Enter on a focused button is a click with no pointer.
    fireEvent.click(controls, { detail: 0 });
    expect(html).not.toHaveAttribute("data-book-bare");
    expect(screen.getByRole("button", { name: "More reading options" })).toHaveFocus();
  });

  it("on a phone the bar stays while it holds the focus, and goes 4 s after it lost it", async () => {
    phone();
    await open();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Reading controls" }));
      const aa = screen.getByRole("button", { name: "Reading settings" });
      act(() => aa.focus());
      await act(() => vi.advanceTimersByTimeAsync(9000));
      expect(html).not.toHaveAttribute("data-book-bare");
      act(() => aa.blur());
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(html).toHaveAttribute("data-book-bare");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("focus mode", () => {
  /** A browser's full screen; `leave` is the browser's own Esc. */
  const browserFullScreen = () => {
    let on: Element | null = null;
    const set = (el: Element | null) => {
      on = el;
      document.dispatchEvent(new Event("fullscreenchange"));
    };
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => on });
    html.requestFullscreen = async () => set(html);
    document.exitFullscreen = async () => set(null);
    return { leave: () => act(() => set(null)), on: () => on !== null };
  };
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenElement");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(html, "requestFullscreen");
  });

  it("no focus mode on a phone: no button and F does nothing", async () => {
    phone();
    await open();
    expect(screen.queryByRole("button", { name: "Focus mode (F)", hidden: true })).toBeNull();
    fireEvent.keyDown(document.body, { key: "f" });
    expect(html).not.toHaveAttribute("data-reading-focus");
    fireEvent.click(screen.getByRole("button", { name: "More reading options" }));
    await screen.findByRole("menuitem", { name: "Edit details…" });
    expect(screen.queryByRole("menuitem", { name: /ocus mode/ })).toBeNull();
  });

  it("leaving full screen ends focus mode", async () => {
    const full = browserFullScreen();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Focus mode (F)" }));
    await waitFor(() => expect(full.on()).toBe(true));
    expect(html).toHaveAttribute("data-reading-focus");
    await act(async () => {});
    full.leave();
    await waitFor(() => expect(html).not.toHaveAttribute("data-reading-focus"));
  });

  it("ends when the window becomes a phone's, and does not come back with a wide one", async () => {
    await open();
    fireEvent.keyDown(document.body, { key: "f" });
    expect(html).toHaveAttribute("data-reading-focus");
    phone();
    fireEvent(window, new Event("resize"));
    expect(html).not.toHaveAttribute("data-reading-focus");
    vi.unstubAllGlobals();
    fireEvent(window, new Event("resize"));
    expect(html).not.toHaveAttribute("data-reading-focus");
    expect(screen.getByRole("button", { name: "Focus mode (F)" })).toBeInTheDocument();
  });

  it("the focus goes from the bar to Leave focus mode, and back to the bar", async () => {
    await open();
    const button = screen.getByRole("button", { name: "Focus mode (F)" });
    button.focus();
    fireEvent.click(button, { detail: 0 });
    const leave = screen.getByRole("button", { name: /^Leave focus mode/ });
    expect(leave).toHaveFocus();
    const exits = within(document.querySelector<HTMLElement>(".reader-focus-exits")!);
    expect(exits.getByRole("link", { name: "Back to Library" })).toBeInTheDocument();
    fireEvent.click(leave, { detail: 0 });
    await waitFor(() => expect(html).not.toHaveAttribute("data-reading-focus"));
    expect(screen.getByRole("button", { name: "Focus mode (F)" })).toHaveFocus();
  });

  it("on a phone the bar stays under an open menu", async () => {
    phone();
    await open();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "Reading controls" }));
      fireEvent.click(screen.getByRole("button", { name: /^Reading mode:/ }));
      // The menu has the focus and stands outside the bar: only its being open holds the bar.
      await act(() => vi.advanceTimersByTimeAsync(9000));
      expect(screen.getByRole("radio", { name: /^Gloss/ })).toBeInTheDocument();
      expect(html).not.toHaveAttribute("data-book-bare");
    } finally {
      vi.useRealTimers();
    }
  });
});
