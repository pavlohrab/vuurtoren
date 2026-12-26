/** The browser's bar color follows the app's theme, not only the phone's. */
import { readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coverBars, initTheme, useDark, useSheetBars, useTheme } from "./theme.js";

const LIGHT = "#ece5d9";
const DARK = "#151210";

function metas(): HTMLMetaElement[] {
  return [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
}

describe("the browser's bar colour", () => {
  beforeEach(() => {
    localStorage.clear();
    document.head.innerHTML = `
      <meta name="theme-color" content="${LIGHT}" media="(prefers-color-scheme: light)" />
      <meta name="theme-color" content="${DARK}" media="(prefers-color-scheme: dark)" />`;
    initTheme();
  });

  it("is the dark background when the app is dark, whatever the phone", () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current[1]("dark"));
    expect(metas().map((m) => m.content)).toEqual([DARK, DARK]);
  });

  it("is the light background when the app is light", () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current[1]("light"));
    expect(metas().map((m) => m.content)).toEqual([LIGHT, LIGHT]);
  });

  it("follows the phone again with As the phone", () => {
    const { result } = renderHook(() => useTheme());
    act(() => result.current[1]("dark"));
    act(() => result.current[1]("system"));
    expect(metas().map((m) => m.content)).toEqual([LIGHT, DARK]);
  });
});

describe("over a page's sheet", () => {
  const html = readFileSync("index.html", "utf8");
  const css = readFileSync("../../packages/ui/src/styles.css", "utf8");
  const token = (name: string) =>
    [...css.matchAll(new RegExp(`^ +--${name}: (#[0-9a-f]{6});`, "gm"))].map((m) => m[1]);

  beforeEach(() => {
    localStorage.clear();
    document.head.innerHTML = html.match(/<meta\s+name="theme-color"[^>]*>/g)!.join("");
    initTheme();
  });
  afterEach(() => {
    coverBars(null);
  });
  const bars = () => metas().map((m) => m.content);

  it("the bar has the sheet's color, and the page's again after it", () => {
    const [light, dark] = token("sheet");
    const { unmount } = renderHook(() => useSheetBars(true));
    expect(bars()).toEqual([light, dark]);
    unmount();
    expect(bars()).toEqual(token("bg").slice(0, 2));
  });

  it("keeps the sheet's color while one of two sheets is there", () => {
    const [light, dark] = token("sheet");
    const page = renderHook(({ on }) => useSheetBars(on), { initialProps: { on: true } });
    const lesson = renderHook(() => useSheetBars(true));
    page.rerender({ on: false });
    expect(bars()).toEqual([light, dark]);
    lesson.unmount();
    expect(bars()).toEqual(token("bg").slice(0, 2));
    page.rerender({ on: true });
    expect(bars()).toEqual([light, dark]);
  });

  it("goes with the app's own theme, and gives way to a page with a tone of its own", () => {
    const [, dark] = token("sheet");
    renderHook(() => useSheetBars(true));
    const { result } = renderHook(() => useTheme());
    act(() => result.current[1]("dark"));
    expect(bars()).toEqual([dark, dark]);
    coverBars(true);
    expect(bars()).toEqual([DARK, DARK]);
  });
});

/** A phone whose own theme a test can change. */
function phone(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  };
  vi.stubGlobal("matchMedia", () => query);
  return {
    listeners,
    turn(to: boolean) {
      query.matches = to;
      listeners.forEach((f) => f());
    },
  };
}

describe("a page with a tone of its own", () => {
  const setDarkBars = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    setDarkBars.mockClear();
    window.VuurtorenInsets = { setDarkBars } as never;
    document.head.innerHTML = `
      <meta name="theme-color" content="${LIGHT}" media="(prefers-color-scheme: light)" />
      <meta name="theme-color" content="${DARK}" media="(prefers-color-scheme: dark)" />`;
  });
  afterEach(() => {
    coverBars(null);
    vi.unstubAllGlobals();
    delete window.VuurtorenInsets;
  });

  it("covers the bars, and null gives them back", () => {
    phone(false);
    initTheme();
    coverBars(true);
    expect(setDarkBars).toHaveBeenLastCalledWith(true);
    expect(metas().map((m) => m.content)).toEqual([DARK, DARK]);
    coverBars(null);
    expect(setDarkBars).toHaveBeenLastCalledWith(false);
    expect(metas().map((m) => m.content)).toEqual([LIGHT, DARK]);
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("stays covered when the phone or the app changes its theme", () => {
    const { turn } = phone(true);
    initTheme();
    const { result } = renderHook(() => useTheme());
    coverBars(true);
    turn(false);
    act(() => result.current[1]("light"));
    expect(setDarkBars).toHaveBeenLastCalledWith(true);
    coverBars(null);
    expect(setDarkBars).toHaveBeenLastCalledWith(false);
    expect(metas().map((m) => m.content)).toEqual([LIGHT, LIGHT]);
  });

  it("useDark is the theme that shows: the app's, else the phone's", () => {
    const { turn, listeners } = phone(false);
    initTheme();
    const before = listeners.size;
    const { result, unmount } = renderHook(() => ({ dark: useDark(), theme: useTheme() }));
    expect(result.current.dark).toBe(false);
    act(() => turn(true));
    expect(result.current.dark).toBe(true);
    act(() => result.current.theme[1]("light"));
    expect(result.current.dark).toBe(false);
    unmount();
    expect(listeners.size).toBe(before);
  });
});
