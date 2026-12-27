import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installScreenKeyboard } from "../platform/screenKeyboard.js";
import { COMPUTER, isComputer, PHONE, useIsComputer } from "./isComputer.js";

/** A window that answers width, height and pointer queries; `turn` changes it and tells the page. */
function stubWindow(start: { w: number; h: number; pointer: "fine" | "coarse" }) {
  let now = start;
  const listeners = new Set<() => void>();
  const feature = (q: string): boolean => {
    const [, name, value] = /^\(([a-z-]+): ([a-z0-9]+)\)$/.exec(q)!;
    const n = parseFloat(value!);
    if (name === "pointer") return value === now.pointer;
    if (name === "min-width") return now.w >= n;
    if (name === "max-width") return now.w <= n;
    if (name === "min-height") return now.h >= n;
    return now.h <= n;
  };
  const answer = (q: string): boolean => {
    const js = q
      .split(", ")
      .map((part) => `(${part})`)
      .join("||")
      .replace(/\([a-z-]+: [a-z0-9]+\)/g, (f) => ` ${feature(f)} `)
      .replace(/\band\b/g, "&&")
      .replace(/\bor\b/g, "||")
      .replace(/\bnot\b/g, "!");
    return new Function(`return ${js}`)() as boolean;
  };
  const size = () => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(now.w);
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(now.h);
  };
  size();
  vi.stubGlobal("matchMedia", (q: string) => ({
    get matches() {
      return answer(q);
    },
    media: q,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }));
  return (to: Partial<typeof start>) => {
    now = { ...now, ...to };
    size();
    // A browser tells the window's size first, then the media queries.
    window.dispatchEvent(new Event("resize"));
    for (const l of [...listeners]) l();
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("isComputer", () => {
  it.each([
    ["an upright phone", 412, 915, "coarse", false],
    ["a phone on its side", 915, 412, "coarse", false],
    ["a large phone on its side", 800, 540, "coarse", false],
    ["an upright tablet", 768, 1024, "coarse", true],
    ["a tablet on its side", 1024, 768, "coarse", true],
    ["a low window with a mouse", 1440, 540, "fine", true],
    ["a narrow window with a mouse", 699, 900, "fine", false],
    ["the narrowest computer", 700, 560, "coarse", true],
  ] as const)("%s (%i x %i, %s)", (_, w, h, pointer, computer) => {
    stubWindow({ w, h, pointer });
    expect(isComputer()).toBe(computer);
    expect(matchMedia(COMPUTER).matches).toBe(computer);
    expect(matchMedia(PHONE).matches).toBe(!computer);
  });

  it("follows the window, and the reader keeps to the width alone", () => {
    const turn = stubWindow({ w: 412, h: 915, pointer: "coarse" });
    const page = renderHook(() => useIsComputer(false));
    const reader = renderHook(() => useIsComputer(true));
    expect([page.result.current, reader.result.current]).toEqual([false, false]);
    act(() => turn({ w: 915, h: 412 }));
    expect([page.result.current, reader.result.current]).toEqual([false, true]);
    act(() => turn({ w: 1280, h: 800 }));
    expect([page.result.current, reader.result.current]).toEqual([true, true]);
  });

  it("a tablet whose keyboard makes the window low stays what it was", () => {
    const turn = stubWindow({ w: 1024, h: 768, pointer: "coarse" });
    const remove = installScreenKeyboard();
    const field = document.body.appendChild(document.createElement("input"));
    const { result } = renderHook(() => useIsComputer(false));
    act(() => field.focus());
    act(() => turn({ h: 400 }));
    expect(result.current).toBe(true);
    act(() => turn({ h: 768 }));
    expect(result.current).toBe(true);
    // Low without a keyboard: split screen.
    act(() => field.blur());
    act(() => turn({ h: 400 }));
    expect(result.current).toBe(false);
    remove();
  });
});

/** Its twin in the stylesheets: the same two queries, or the shell's `data-frame`. */
describe("the stylesheets", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? files(join(dir, e.name))
        : e.name.endsWith(".css")
          ? [join(dir, e.name)]
          : [],
    );
  const queries = (f: string) =>
    [...readFileSync(f, "utf8").matchAll(/@media ([^{]+?)\s*\{/g)].map((m) => m[1]!);

  it.each([
    ...files("src/screens/today"),
    ...["lessonFrame", "pageHead", "pageParts", "look050"].map(
      (f) => `../../packages/ui/src/${f}.css`,
    ),
  ])("%s: a query for a computer is the one of isComputer.ts", (f) => {
    // With a mouse there is no phone on its side to think of. In a lesson 439 px high the width
    // alone says whether × has a place beside the column.
    const CLOSE_IN_THE_LINE = "(max-height: 439px) and (max-width: 699px)";
    for (const q of queries(f).filter(
      (q) => /width[^)]*(699|700)px/.test(q) && !/ and \(pointer: fine\)$/.test(q),
    ))
      expect([COMPUTER, PHONE, CLOSE_IN_THE_LINE]).toContain(q);
  });
  it("the frame's sizes hang on `data-frame`, and its pages' on the same", () => {
    const css = readFileSync("src/siteLook.css", "utf8");
    const left = [
      ...css.matchAll(/@media \((?:max-width: 699|min-width: 700)px\) \{\s*([^{]+)\{/g),
    ];
    expect(left.map((m) => m[1]!.trim())).toEqual([]);
  });

  it("Library, Words and Review have the phone's rules by the frame, not by the width", () => {
    const left = ["library", "words", "review"].flatMap((d) =>
      files(`src/screens/${d}`).flatMap((f) =>
        [
          ...readFileSync(f, "utf8").matchAll(
            /@media [^{]*width[^{)]*(?:699|700)px[^{]*\{\s*([^{]+)\{/g,
          ),
        ].map((m) => m[1]!.trim()),
      ),
    );
    expect(left).toEqual([]);
    // How much of a row one story takes: the covers' width, set by the frame.
    expect(readFileSync("src/screens/library/storiesShelf.css", "utf8")).toMatch(
      /:where\(\.shell\[data-frame="phone"\]\) \{\s*\.lib-stories \{\s*--lib-cover-w:/,
    );
  });
});
