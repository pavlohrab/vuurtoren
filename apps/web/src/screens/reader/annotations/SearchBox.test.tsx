/**
 * Search in this text: the field on top of Contents, the results grouped by heading, the jump and
 * the mark it leaves on the match until the next tap.
 */
import type { OutlineEntry } from "@app/core";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import {
  fakeBookLayout,
  fakeFlowLayout,
  firstWordInView,
  flowScroller,
  flowWord,
  LINE,
  WORD_JUMP_DOWN,
} from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";
import { SearchField, SearchResults, type TextSearch, useTextSearch } from "./SearchBox.js";
import * as searchModule from "./search.js";

// The real search, counted: Enter must search once.
/** The `highlighted` set each Reader render was given, in order. */
const readerHighlighted: (ReadonlySet<number> | undefined)[] = [];
vi.mock("@app/ui", async (real) => {
  const mod = await real<typeof import("@app/ui")>();
  const Real = mod.Reader;
  // The real (memo'd) Reader, with each set it is given noted.
  function Reader(props: React.ComponentProps<typeof Real>) {
    readerHighlighted.push(props.highlighted);
    return <Real {...props} />;
  }
  return { ...mod, Reader };
});
vi.mock("./search.js", async (real) => {
  const mod = await real<typeof import("./search.js")>();
  return { ...mod, searchText: vi.fn(mod.searchText) };
});

const SLOW = { timeout: 4000 };

const CONTENT =
  "Begin hier met de kat.\n\nKop een\n\nDe kat slaapt.\n\nKop twee\n\nDe hond rent.\nDe kat zingt.";
const OUTLINE: OutlineEntry[] = [
  { level: 2, text: "Kop een", char: CONTENT.indexOf("Kop een") },
  { level: 2, text: "Kop twee", char: CONTENT.indexOf("Kop twee") },
];

/** The search for `query` at once (no wait). */
function searched(query: string, content = CONTENT): TextSearch | null {
  const { result } = renderHook(() => useTextSearch(content, OUTLINE, query, 0));
  return result.current.search;
}

/** The results as read: group headings, rows (the snippet) and their pages. */
const listed = () =>
  [...document.querySelectorAll<HTMLElement>(".search-group, .search-hit")].map((r) =>
    r.classList.contains("search-group")
      ? `# ${r.textContent}`
      : r.querySelector(".search-snippet")!.textContent! +
        (r.querySelector(".search-page")
          ? ` | ${r.querySelector(".search-page")!.textContent}`
          : ""),
  );

describe("SearchField", () => {
  function Field() {
    const [q, setQ] = useState("");
    return <SearchField value={q} onChange={setQ} />;
  }

  it("is a .k-input named and hinted Search this text; Clear empties it and keeps the focus", async () => {
    render(<Field />);
    const box = screen.getByRole("searchbox", { name: "Search this text" });
    expect(box).toHaveClass("k-input");
    expect(box).toHaveAttribute("placeholder", "Search this text");
    expect(screen.queryByRole("button", { name: "Clear the search" })).toBeNull();
    await userEvent.type(box, "kat");
    await userEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(box).toHaveValue("");
    expect(document.activeElement).toBe(box);
    expect(screen.queryByRole("button", { name: "Clear the search" })).toBeNull();
  });

  it("Enter asks for the first result", async () => {
    const onEnter = vi.fn();
    render(<SearchField value="kat" onChange={() => {}} onEnter={onEnter} />);
    await userEvent.type(screen.getByRole("searchbox"), "{Enter}");
    expect(onEnter).toHaveBeenCalledTimes(1);
  });
});

describe("useTextSearch", () => {
  it("is null under two characters, so the tabs show", () => {
    expect(searched("")).toBeNull();
    expect(searched("k")).toBeNull();
    expect(searched(" k ")).toBeNull();
    expect(searched("ka")).not.toBeNull();
  });

  it("waits until the typing stops", async () => {
    const { result, rerender } = renderHook(({ q }) => useTextSearch(CONTENT, OUTLINE, q, 30), {
      initialProps: { q: "" },
    });
    rerender({ q: "ka" });
    expect(result.current.search).toBeNull();
    await waitFor(() => expect(result.current.search?.query).toBe("ka"));
    rerender({ q: "kat" });
    expect(result.current.search?.query).toBe("ka");
    await waitFor(() => expect(result.current.search?.query).toBe("kat"));
    // Under two characters the tabs come back at once.
    rerender({ q: "k" });
    expect(result.current.search).toBeNull();
  });

  it("flush searches once: the results it shows are the ones it returned", () => {
    const { result, rerender } = renderHook(({ q }) => useTextSearch(CONTENT, OUTLINE, q, 10_000), {
      initialProps: { q: "" },
    });
    rerender({ q: "kat" });
    const spy = vi.mocked(searchModule.searchText);
    spy.mockClear();
    let now: TextSearch | null = null;
    act(() => {
      now = result.current.flush();
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.current.search).toBe(now);
  });

  it("flush: the search for what is typed now, without the wait, also on show", () => {
    const { result, rerender } = renderHook(({ q }) => useTextSearch(CONTENT, OUTLINE, q, 10_000), {
      initialProps: { q: "" },
    });
    rerender({ q: "kat" });
    expect(result.current.search).toBeNull();
    let now: TextSearch | null = null;
    act(() => {
      now = result.current.flush();
    });
    expect(now!.query).toBe("kat");
    expect(now!.total).toBe(3);
    expect(result.current.search?.query).toBe("kat");
    // Under two characters there is nothing to flush.
    rerender({ q: "k" });
    expect(result.current.flush()).toBeNull();
  });

  it("past 200 results it keeps the first 200 and says there are more", () => {
    const s = searched("kat", Array<string>(250).fill("kat").join(" "))!;
    expect(s.total).toBe(200);
    expect(s.more).toBe(true);
    expect(s.groups.flatMap((g) => g.hits)).toHaveLength(200);
  });
});

describe("SearchResults", () => {
  function results(query: string, props: Partial<React.ComponentProps<typeof SearchResults>> = {}) {
    const onJump = vi.fn();
    const view = render(
      <SearchResults search={searched(query)!} lang="nl" onJump={onJump} {...props} />,
    );
    return { onJump, unmount: view.unmount };
  }

  it("groups the results under their headings, with the count", () => {
    results("kat");
    expect(screen.getByText("3 results")).toBeInTheDocument();
    expect(listed()).toEqual([
      "Begin hier met de kat.",
      "# Kop een",
      "De kat slaapt.",
      "# Kop twee",
      "De hond rent. De kat zingt.",
    ]);
  });

  it("a snippet stays in its paragraph, and a cut shows as …", () => {
    const long = `${Array<string>(20).fill("woord").join(" ")} de kat ${Array<string>(20).fill("boom").join(" ")}`;
    render(<SearchResults search={searched("kat", long)!} lang="nl" onJump={() => {}} />);
    const text = document.querySelector(".search-snippet")!.textContent!;
    expect(text).toMatch(/^…woord .* de kat boom .* boom…$/);
  });

  it("marks the match in each snippet; a snippet keeps no line break or double space", () => {
    results("KAT");
    const marks = [...document.querySelectorAll(".search-snippet mark")].map((m) => m.textContent);
    expect(marks).toEqual(["kat", "kat", "kat"]);
    for (const s of document.querySelectorAll(".search-snippet"))
      expect(s.textContent).not.toMatch(/\n|\s\s/);
  });

  it("the count is a polite status, so a screen reader hears it; so is the no-results line", () => {
    const { unmount } = results("kat");
    expect(screen.getByRole("status")).toHaveTextContent("3 results");
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    unmount();
    results("vogel");
    expect(screen.getByRole("status")).toHaveTextContent("No results for “vogel” in this text.");
  });

  it("one result says so", () => {
    results("slaapt");
    expect(screen.getByText("1 result")).toBeInTheDocument();
  });

  it("past 200 results the count says only the first 200 are listed", () => {
    const search = searched("kat", Array<string>(250).fill("kat").join(" "))!;
    render(<SearchResults search={search} lang="nl" onJump={() => {}} />);
    expect(screen.getByText("More than 200 results. Here are the first 200.")).toBeInTheDocument();
  });

  it("no results: one line says so, with the words searched", () => {
    results("vogel");
    expect(screen.getByText("No results for “vogel” in this text.")).toBeInTheDocument();
    expect(document.querySelector(".search-hit")).toBeNull();
  });

  it("shows pages only when it is given them (Book)", () => {
    const { unmount } = render(
      <SearchResults
        search={searched("kat")!}
        lang="nl"
        onJump={() => {}}
        pageOf={(c) => (c < 30 ? 1 : 12)}
      />,
    );
    expect([...document.querySelectorAll(".search-page")].map((p) => p.textContent)).toEqual([
      "Page 1",
      "Page 12",
      "Page 12",
    ]);
    unmount();
    results("kat");
    expect(document.querySelector(".search-page")).toBeNull();
  });

  it("snippets and headings are in the text's language; the count is not", () => {
    results("kat");
    for (const s of document.querySelectorAll(".search-snippet, .search-group"))
      expect(s).toHaveAttribute("lang", "nl");
    expect(screen.getByText("3 results")).not.toHaveAttribute("lang");
  });

  it("a tap on a result jumps to its match; the current one is marked", async () => {
    const { onJump } = results("kat", { current: CONTENT.lastIndexOf("kat") });
    const hits = screen.getAllByRole("button");
    expect(hits[2]).toHaveAttribute("aria-current", "true");
    expect(hits[0]).not.toHaveAttribute("aria-current");
    await userEvent.click(hits[1]!);
    const at = CONTENT.indexOf("kat", CONTENT.indexOf("Kop een"));
    expect(onJump).toHaveBeenCalledWith({ start: at, end: at + 3 });
  });
});

describe("Search in the reader", () => {
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  let restoreLayout = () => {};
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    restoreLayout();
    restoreLayout = () => {};
    vi.unstubAllGlobals();
  });

  // Learning evidence and annotation events: a search writes none of them.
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

  async function open(calls: string[] = [], highlight?: string) {
    const services = createMockServices({ latencyMs: 0, demoLibrary: true });
    if (highlight) {
      const start = (await services.getReading("t-trein"))!.text.content.indexOf(highlight);
      await services.addAnnotation!({
        textId: "t-trein",
        kind: "highlight",
        start,
        end: start + highlight.length,
        segment: 0,
        quote: highlight,
        color: "purple",
      });
    }
    render(
      <App
        services={noting(calls)(services)}
        history={createMemoryHistory({ initialEntries: ["/read/t-trein"] })}
      />,
    );
    await screen.findAllByRole("button", { name: "Contents" }, SLOW);
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    return { services, content: (await services.getReading("t-trein"))!.text.content };
  }
  const panel = () => screen.getByRole("complementary", { name: "Contents" });
  const field = () => within(panel()).getByRole("searchbox", { name: "Search this text" });
  const boxesOf = (c: string) =>
    [...document.querySelectorAll<HTMLElement>(`.reader-turn .hl-box[data-c='${c}']`)].filter(
      (b) => !b.closest(".book-leaves"),
    );
  /** The tapped match's strong mark; the other matches' faint tint. */
  const matchBoxes = () => boxesOf("match");
  const foundBoxes = () => boxesOf("found");
  /** Scroll: a word jumped to sits WORD_JUMP_DOWN under the clear top. */
  const jumpedTop = (word: HTMLElement) => Number(word.dataset["i"]) * LINE - WORD_JUMP_DOWN;

  it("search sits on top of Contents; results take the tabs' place, and Clear brings them back", async () => {
    await open();
    expect(panel().querySelector(".contents-head")!.contains(field())).toBe(true);
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    expect(listed()).toEqual([
      "# De reis",
      expect.stringContaining("met de trein naar"),
      "# Het station",
      expect.stringContaining("naar hun trein."),
    ]);
    expect(within(panel()).queryByRole("tablist")).toBeNull();
    await userEvent.click(within(panel()).getByRole("button", { name: "Clear the search" }));
    expect(field()).toHaveValue("");
    expect(document.querySelector(".search-hit")).toBeNull();
    expect(within(panel()).getByRole("tablist")).toBeInTheDocument();
  });

  it("Enter in the field jumps to the first result", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    await userEvent.type(field(), "{Enter}");
    const words = [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")];
    const trein = words.find((w) => w.textContent === "trein")!;
    expect(flowScroller().scrollTop).toBe(jumpedTop(trein));
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
  });

  it("Enter right after typing searches what is typed now, never the last search", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    await userEvent.type(field(), "Amsterdam");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    // «Amsterdam» first shows in De reis; «groot» only in Het station.
    await userEvent.clear(field());
    await userEvent.type(field(), "groot{Enter}");
    expect(flowScroller().scrollTop).toBe(jumpedTop(flowWord("groot")));
    expect(listed()).toEqual(["# Het station", expect.stringContaining("groot")]);
  });

  it("every match has a faint tint while the search is on; the tapped one the strong mark; Clear takes them away", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const calls: string[] = [];
    await open(calls);
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    // Each «trein» is one word on one line: one box each.
    await waitFor(() => expect(foundBoxes()).toHaveLength(2));
    expect(matchBoxes()).toHaveLength(0);
    calls.length = 0;
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    await waitFor(() => expect(matchBoxes()).toHaveLength(1));
    // The tapped one is not tinted under its mark too.
    expect(foundBoxes()).toHaveLength(1);
    // The next tap (here beside the words) takes the strong mark; the tint stays while the
    // search is on.
    await userEvent.click(flowWord("station").closest("p")!);
    await waitFor(() => expect(matchBoxes()).toHaveLength(0));
    expect(foundBoxes()).toHaveLength(2);
    await userEvent.click(within(panel()).getByRole("button", { name: "Clear the search" }));
    await waitFor(() => expect(foundBoxes()).toHaveLength(0));
    // Nothing is saved for a tint or a mark.
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
  });

  it("while the search is on its matches' words take data-found, so a to-learn fill gives way to the tint; Clear gives it back", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    const treins = () =>
      [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")].filter((w) =>
        /^trein/.test(w.textContent!),
      );
    expect(treins().some((w) => w.hasAttribute("data-found"))).toBe(false);
    await userEvent.type(field(), "hun trein");
    await waitFor(() => expect(listed()).toHaveLength(2), SLOW);
    // «hun trein»: both words, the space between them, and no other word.
    await waitFor(() => expect(flowWord("hun")).toHaveAttribute("data-found"));
    expect(treins().map((w) => w.hasAttribute("data-found"))).toEqual([false, true]);
    expect(flowWord("naar")).not.toHaveAttribute("data-found");
    // The tapped match keeps it too.
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
    expect(flowWord("hun")).toHaveAttribute("data-found");
    await userEvent.click(within(panel()).getByRole("button", { name: "Clear the search" }));
    await waitFor(() => expect(flowWord("hun")).not.toHaveAttribute("data-found"));
    expect(treins().some((w) => w.hasAttribute("data-found"))).toBe(false);
  });

  it("a search does not draw the text again: the words' highlighted set keeps its identity", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    const before = readerHighlighted.at(-1);
    expect(before).toBeDefined();
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    await waitFor(() => expect(foundBoxes()).toHaveLength(2));
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    await waitFor(() => expect(matchBoxes()).toHaveLength(1));
    await userEvent.click(within(panel()).getByRole("button", { name: "Clear the search" }));
    await waitFor(() => expect(foundBoxes()).toHaveLength(0));
    // Every Reader render on the way got the same set.
    expect(new Set(readerHighlighted.slice(readerHighlighted.indexOf(before!)))).toEqual(
      new Set([before]),
    );
  });

  it("on a highlight the tint and the mark keep the highlight's color: no fill, only their line", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open([], "de trein naar");
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(foundBoxes()).toHaveLength(2), SLOW);
    // The first «trein» is under the highlight, the second is not.
    expect(foundBoxes().map((b) => b.hasAttribute("data-on-hl"))).toEqual([true, false]);
    await userEvent.click(within(panel()).getByRole("button", { name: /met de trein/ }));
    await waitFor(() => expect(matchBoxes()).toHaveLength(1));
    expect(matchBoxes()[0]).toHaveAttribute("data-on-hl");
    // The highlight's own box is still drawn.
    expect(boxesOf("purple").length).toBeGreaterThan(0);
  });

  it("emptying the field takes the strong mark away at once: by Clear, or by deleting the words", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    for (const empty of ["clear", "delete"] as const) {
      await userEvent.type(field(), "trein");
      await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
      await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
      await waitFor(() => expect(matchBoxes()).toHaveLength(1));
      if (empty === "clear")
        await userEvent.click(within(panel()).getByRole("button", { name: "Clear the search" }));
      else await userEvent.clear(field());
      await waitFor(() => expect(matchBoxes()).toHaveLength(0));
      expect(foundBoxes()).toHaveLength(0);
    }
  });

  it("no results: the line says so", async () => {
    await open();
    await userEvent.type(field(), "fiets");
    expect(
      await within(panel()).findByText("No results for “fiets” in this text.", {}, SLOW),
    ).toBeInTheDocument();
  });

  it("Scroll: no pages; a tap scrolls to the match, marks it until the next tap, and saves only the place", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    const calls: string[] = [];
    const { services, content } = await open(calls);
    await userEvent.type(field(), "hun tr");
    await waitFor(() => expect(listed()).toHaveLength(2), SLOW);
    expect(panel().querySelector(".search-page")).toBeNull();
    calls.length = 0;
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    // The match starts at «hun»: that word goes 30% down the view, and the mark is on it.
    const hun = flowWord("hun");
    expect(flowScroller().scrollTop).toBe(jumpedTop(hun));
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
    expect(parseFloat(matchBoxes()[0]!.style.top)).toBe(FADE_PX + WORD_JUMP_DOWN);
    // The place saved is the first word on screen, as after any move in Scroll.
    const at = content.indexOf("hun trein");
    const first = content.lastIndexOf(firstWordInView().textContent!, at);
    await waitFor(
      async () => expect((await services.getReading("t-trein"))?.text.place?.char).toBe(first),
      SLOW,
    );
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
    // No highlight: only the mark and the tint.
    expect(
      document.querySelector(".hl-box:not([data-c='match']):not([data-c='found'])"),
    ).toBeNull();
    // The result jumped to is marked in the list.
    expect(within(panel()).getByRole("button", { name: /hun trein/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // The next tap in the text takes the mark away.
    await userEvent.click(flowWord("station"));
    await waitFor(() => expect(matchBoxes()).toHaveLength(0));
    expect(calls.filter((c) => ["addAnnotation", "removeAnnotation"].includes(c))).toEqual([]);
  });

  it("a match inside a word marks that word and jumps to it", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    await userEvent.type(field(), "terdam is");
    await waitFor(() => expect(listed()).toHaveLength(2), SLOW);
    await userEvent.click(within(panel()).getByRole("button", { name: /Amsterdam is groot/ }));
    const words = [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")];
    const amsterdam = words.filter((w) => w.textContent === "Amsterdam")[1]!;
    expect(flowScroller().scrollTop).toBe(jumpedTop(amsterdam));
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
    // The mark starts on «Amsterdam», the word the match starts in.
    expect(parseFloat(matchBoxes()[0]!.style.top)).toBe(FADE_PX + WORD_JUMP_DOWN);
  });

  it("Book: each result shows its page, and a tap goes to that page", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    await open();
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of/), SLOW);
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    const treins = [...document.querySelectorAll<HTMLElement>(".book-flow .k-tok[data-i]")]
      .filter((w) => !w.closest(".book-leaves") && /^trein/.test(w.textContent!))
      .map((w) => Math.floor(Number(w.dataset["i"]) / 4) + 1);
    expect(treins).toHaveLength(2);
    await waitFor(() =>
      expect([...panel().querySelectorAll(".search-page")].map((p) => p.textContent)).toEqual(
        treins.map((p) => `Page ${p}`),
      ),
    );
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    await waitFor(() => expect(pageLine()).toMatch(new RegExp(`^Page ${treins[1]} of`)), SLOW);
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
  });
});
