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
import {
  SearchField,
  SearchResults,
  searchStatus,
  type TextSearch,
  useTextSearch,
} from "./SearchBox.js";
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
    // The text marks every match: the 200 are for the list only.
    expect(s.all).toHaveLength(250);
  });

  it("keeps the folded text while it is in use and lets it go with the reader", () => {
    const content = "één kat, één hond. ".repeat(50);
    const normalize = vi.spyOn(String.prototype, "normalize");
    try {
      const first = renderHook(({ q }) => useTextSearch(content, OUTLINE, q, 0), {
        initialProps: { q: "een" },
      });
      const once = normalize.mock.calls.length;
      expect(once).toBeGreaterThanOrEqual(200);
      first.rerender({ q: "hond" });
      expect(normalize.mock.calls.length - once).toBeLessThanOrEqual(4);
      first.unmount();
      // A new reader folds the text again: nothing was kept after the last one went.
      const before = normalize.mock.calls.length;
      renderHook(() => useTextSearch(content, OUTLINE, "een", 0));
      expect(normalize.mock.calls.length - before).toBeGreaterThanOrEqual(200);
    } finally {
      normalize.mockRestore();
    }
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
    expect(screen.getByText("“kat” is in this text 3 times.")).toBeInTheDocument();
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

  it("the count and the no-results line are no live region: the panel's one status reads them", () => {
    const { unmount } = results("kat");
    expect(screen.getByText("“kat” is in this text 3 times.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    results("vogel");
    expect(screen.getByText("“vogel” is not in this text.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("searchStatus says what the visible line says, and nothing without a search", () => {
    expect(searchStatus(null)).toBe("");
    expect(searchStatus(searched("kat"))).toBe("“kat” is in this text 3 times.");
    expect(searchStatus(searched("slaapt"))).toBe("“slaapt” is in this text 1 time.");
    expect(searchStatus(searched("vogel"))).toBe("“vogel” is not in this text.");
    expect(searchStatus(searched("kat", Array<string>(250).fill("kat").join(" ")))).toBe(
      "“kat” is in this text more than 200 times. Here are the first 200.",
    );
  });

  it("a snippet cut right after a sentence's end shows no … after it", () => {
    const text = `de kat ${"x ".repeat(15)}woont. ${Array<string>(20).fill("boom").join(" ")}`;
    render(<SearchResults search={searched("kat", text)!} lang="nl" onJump={() => {}} />);
    const snippet = document.querySelector(".search-snippet")!.textContent!;
    expect(snippet).toMatch(/woont\.$/);
  });

  it("one result says so", () => {
    results("slaapt");
    expect(screen.getByText("“slaapt” is in this text 1 time.")).toBeInTheDocument();
  });

  it("past 200 results the count says only the first 200 are listed", () => {
    const search = searched("kat", Array<string>(250).fill("kat").join(" "))!;
    render(<SearchResults search={search} lang="nl" onJump={() => {}} />);
    expect(
      screen.getByText("“kat” is in this text more than 200 times. Here are the first 200."),
    ).toBeInTheDocument();
  });

  it("no results: one line says so, with the words searched", () => {
    results("vogel");
    expect(screen.getByText("“vogel” is not in this text.")).toBeInTheDocument();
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
    expect(screen.getByText("“kat” is in this text 3 times.")).not.toHaveAttribute("lang");
  });

  it("a snippet takes its own direction", () => {
    results("kat");
    for (const s of document.querySelectorAll(".search-snippet"))
      expect(s).toHaveAttribute("dir", "auto");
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

  async function open(
    calls: string[] = [],
    highlight?: string,
    {
      wrap = (s) => s,
      contents = true,
      text = "t-trein",
    }: {
      /** Changes what the services give (a blank in Cloze). */
      wrap?: (s: AppServices) => AppServices;
      /** Opens Contents (on a computer). */
      contents?: boolean;
      /** The text to open, or the words of a pasted one. */
      text?: string | { paste: string };
    } = {},
  ) {
    const services = createMockServices({ latencyMs: 0, demoLibrary: true });
    const id =
      typeof text === "string"
        ? text
        : await services.importText({ kind: "paste", content: text.paste, title: "Katten" });
    if (highlight) {
      const start = (await services.getReading(id))!.text.content.indexOf(highlight);
      await services.addAnnotation!({
        textId: id,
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
        services={noting(calls)(wrap(services))}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    await screen.findAllByRole("button", { name: "Contents" }, SLOW);
    if (contents)
      await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    return { services, content: (await services.getReading(id))!.text.content };
  }
  /** The text's open blank on `word`, wherever it falls (Cloze). */
  const blanking =
    (word: string) =>
    (s: AppServices): AppServices => ({
      ...s,
      getReading: async (id: string) => {
        const v = await s.getReading(id);
        if (!v) return v;
        const i = v.tokens.find((t) => v.text.content.slice(t.start, t.end) === word)!.i;
        return {
          ...v,
          plans: v.plans.map((p) => ({
            ...p,
            clozes: p.tokens.some((t) => t.i === i) ? [i] : [],
            tokens: p.tokens.map((t) =>
              t.i === i
                ? { ...t, label: "cloze" as const }
                : t.label === "cloze"
                  ? { ...t, label: "known" as const }
                  : t,
            ),
          })),
        };
      },
    });
  const contentsEl = () => document.getElementById("reader-contents")!;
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
      await within(panel()).findByText(
        "“fiets” is not in this text.",
        { selector: ".contents-empty" },
        SLOW,
      ),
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

  it("every match has its line in the text, also past the 200 the list shows", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open([], undefined, {
      text: { paste: Array<string>(210).fill("De kat slaapt.").join("\n\n") },
    });
    await userEvent.type(field(), "kat");
    await waitFor(() => expect(document.querySelectorAll(".search-hit")).toHaveLength(200), SLOW);
    const kats = [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")].filter(
      (w) => w.textContent === "kat",
    );
    expect(kats).toHaveLength(210);
    await waitFor(() => expect(kats.at(-1)).toHaveAttribute("data-found"));
    expect(kats.every((w) => w.hasAttribute("data-found"))).toBe(true);
    // Each «kat» is one word on one line: one line each.
    expect(foundBoxes()).toHaveLength(210);
  });

  it("any change to the words searched takes the strong mark away", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    await userEvent.click(within(panel()).getByRole("button", { name: /hun trein/ }));
    await waitFor(() => expect(matchBoxes()).toHaveLength(1));
    // Back in the field by the keyboard, so no tap in the page: one more letter.
    field().focus();
    await userEvent.keyboard("{End}x");
    await waitFor(() => expect(matchBoxes()).toHaveLength(0));
    // And back: the words match again, but the mark stays gone; the tints come back.
    await userEvent.keyboard("{Backspace}");
    await waitFor(() => expect(foundBoxes()).toHaveLength(2), SLOW);
    expect(matchBoxes()).toHaveLength(0);
  });

  it("one status in the panel says the count or that nothing was found: it stays while the panel is open, only its text changes", async () => {
    await open();
    const statuses = () => within(contentsEl()).getAllByRole("status");
    expect(statuses()).toHaveLength(1);
    const status = statuses()[0]!;
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(/^$/);
    await userEvent.type(field(), "trein");
    await waitFor(
      () => expect(status).toHaveTextContent(/^“trein” is in this text 2 times\.$/),
      SLOW,
    );
    expect(statuses()).toEqual([status]);
    await userEvent.clear(field());
    await userEvent.type(field(), "fiets");
    await waitFor(() => expect(status).toHaveTextContent(/^“fiets” is not in this text\.$/), SLOW);
    expect(statuses()).toEqual([status]);
    await userEvent.clear(field());
    expect(status).toHaveTextContent(/^$/);
    expect(statuses()).toEqual([status]);
  });

  it("Escape in a filled field empties it first; a second Escape closes Contents", async () => {
    await open();
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    await userEvent.keyboard("{Escape}");
    expect(field()).toHaveValue("");
    expect(document.activeElement).toBe(field());
    expect(contentsEl()).toHaveAttribute("data-open");
    await userEvent.keyboard("{Escape}");
    expect(contentsEl()).not.toHaveAttribute("data-open");
  });

  it("/ opens Contents with the focus in the search field; the Contents button still starts on the row", async () => {
    await open([], undefined, { contents: false });
    expect(contentsEl()).not.toHaveAttribute("data-open");
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("/");
    await waitFor(() => expect(contentsEl()).toHaveAttribute("data-open"));
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(field()).toHaveValue("");
    // Already open, from a row: / goes to the field too.
    await userEvent.keyboard("{Escape}");
    expect(contentsEl()).not.toHaveAttribute("data-open");
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await waitFor(() => expect(contentsEl()).toHaveAttribute("data-open"));
    expect(document.activeElement).not.toBe(field());
    expect(contentsEl().contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("/");
    expect(document.activeElement).toBe(field());
    expect(field()).toHaveValue("");
    // The shortcuts list names it.
    await userEvent.keyboard("{Escape}");
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("?");
    const keys = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(keys).getByText("/")).toBeInTheDocument();
    expect(within(keys).getByText("Search this text")).toBeInTheDocument();
  });

  it("on a computer, closing Contents takes the tints away; opening it again brings them back", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open();
    await userEvent.type(field(), "trein");
    await waitFor(() => expect(foundBoxes()).toHaveLength(2), SLOW);
    await userEvent.click(within(panel()).getByRole("button", { name: "Close Contents" }));
    await waitFor(() => expect(foundBoxes()).toHaveLength(0));
    expect(document.querySelector("[data-found]")).toBeNull();
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await waitFor(() => expect(foundBoxes()).toHaveLength(2));
  });

  it("on a phone the tints stay after the sheet closes on a jump", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restoreLayout = fakeFlowLayout();
    await open([], undefined, { contents: false });
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--phone")!);
    const sheet = screen.getByRole("dialog", { name: "Contents" });
    await userEvent.type(within(sheet).getByRole("searchbox"), "trein");
    await waitFor(() => expect(listed()).toHaveLength(4), SLOW);
    await userEvent.click(within(sheet).getByRole("button", { name: /hun trein/ }));
    expect(contentsEl()).not.toHaveAttribute("data-open");
    await waitFor(() => expect(matchBoxes()).toHaveLength(1));
    expect(foundBoxes()).toHaveLength(1);
  });

  it("Cloze: an open blank's word is not found, and a snippet over the blank does not show it", async () => {
    await open([], undefined, { wrap: blanking("groot") });
    await userEvent.click(await screen.findByRole("tab", { name: "Cloze" }));
    await waitFor(() => expect(document.querySelector("input.k-cloze")).not.toBeNull(), SLOW);
    await userEvent.type(field(), "groot");
    expect(
      await within(panel()).findByText(
        "“groot” is not in this text.",
        { selector: ".contents-empty" },
        SLOW,
      ),
    ).toBeInTheDocument();
    await userEvent.clear(field());
    await userEvent.type(field(), "Amsterdam is");
    await waitFor(() => expect(listed()).toHaveLength(2), SLOW);
    const snippet = listed()[1]!;
    expect(snippet).toContain("Amsterdam is");
    expect(snippet).not.toMatch(/groot/i);
  });
});
