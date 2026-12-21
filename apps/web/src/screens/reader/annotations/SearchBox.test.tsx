/**
 * Search in this text: the field on top of Contents, the results grouped by heading, the jump and
 * the mark it leaves on the match until the next tap.
 */
import type { OutlineEntry } from "@app/core";
import { createMemoryHistory } from "@tanstack/react-router";
import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeBookLayout, fakeFlowLayout, flowScroller, flowWord, LINE } from "../fakeFlowLayout.js";
import { SearchField, SearchResults, type TextSearch, useTextSearch } from "./SearchBox.js";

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
  return result.current;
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
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.query).toBe("ka"));
    rerender({ q: "kat" });
    expect(result.current?.query).toBe("ka");
    await waitFor(() => expect(result.current?.query).toBe("kat"));
    // Under two characters the tabs come back at once.
    rerender({ q: "k" });
    expect(result.current).toBeNull();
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
    render(<SearchResults search={searched(query)!} lang="nl" onJump={onJump} {...props} />);
    return { onJump };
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

  async function open(calls: string[] = []) {
    const services = createMockServices({ latencyMs: 0, demoLibrary: true });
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
  const matchBoxes = () =>
    [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box[data-c='match']")].filter(
      (b) => !b.closest(".book-leaves"),
    );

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
    expect(flowScroller().scrollTop).toBe(Number(trein.dataset["i"]) * LINE);
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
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
    // The match starts at «hun»: that word goes to the top.
    const hun = flowWord("hun");
    expect(flowScroller().scrollTop).toBe(Number(hun.dataset["i"]) * LINE);
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
    const at = content.indexOf("hun trein");
    await waitFor(
      async () => expect((await services.getReading("t-trein"))?.text.place?.char).toBe(at),
      SLOW,
    );
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
    expect(document.querySelector(".hl-box:not([data-c='match'])")).toBeNull();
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
    const { services, content } = await open();
    await userEvent.type(field(), "terdam is");
    await waitFor(() => expect(listed()).toHaveLength(2), SLOW);
    await userEvent.click(within(panel()).getByRole("button", { name: /Amsterdam is groot/ }));
    const words = [...document.querySelectorAll<HTMLElement>(".scroll-flow .k-tok[data-i]")];
    const amsterdam = words.filter((w) => w.textContent === "Amsterdam")[1]!;
    expect(flowScroller().scrollTop).toBe(Number(amsterdam.dataset["i"]) * LINE);
    await waitFor(() => expect(matchBoxes().length).toBeGreaterThan(0));
    const at = content.indexOf("Amsterdam is");
    await waitFor(
      async () => expect((await services.getReading("t-trein"))?.text.place?.char).toBe(at),
      SLOW,
    );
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
