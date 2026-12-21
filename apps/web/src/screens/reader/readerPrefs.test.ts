import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DEFAULT_PREFS, prefsStyle, readPrefs, useReaderPrefs, writePrefs } from "./readerPrefs.js";

const KEY = "vuurtoren-reader-prefs";
afterEach(() => localStorage.clear());

describe("book settings", () => {
  it("turn pages by default, follow the finger, two pages when wide, justified, volume keys on (Android)", () => {
    expect(readPrefs()).toMatchObject({
      pages: "turn",
      turn: "paper",
      spread: true,
      justify: true,
      volumeKeys: true,
      margins: "normal",
    });
    expect(DEFAULT_PREFS.pages).toBe("turn");
  });

  it("keeps the choices and drops unknown ones", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        pages: "scroll",
        turn: "paper",
        spread: false,
        justify: "yes",
        volumeKeys: true,
      }),
    );
    expect(readPrefs()).toMatchObject({
      pages: "scroll",
      turn: "paper",
      spread: false,
      justify: true,
      volumeKeys: true,
    });
    localStorage.setItem(KEY, JSON.stringify({ pages: "fold", turn: "curl" }));
    expect(readPrefs()).toMatchObject({ pages: "turn", turn: "paper" });
  });

  it("turns the old line width into margins: a wide line is narrow margins", () => {
    localStorage.setItem(KEY, JSON.stringify({ width: "wide" }));
    expect(readPrefs().margins).toBe("narrow");
    localStorage.setItem(KEY, JSON.stringify({ width: "narrow" }));
    expect(readPrefs().margins).toBe("wide");
    // The line length in scroll mode stays what it was.
    expect(prefsStyle(readPrefs())["--measure"]).toBe("36rem");
    localStorage.setItem(KEY, JSON.stringify({ width: "narrow", margins: "normal" }));
    expect(readPrefs().margins).toBe("normal");
  });
});

describe("old prefs", () => {
  it("old prefs with englishAI still load", () => {
    localStorage.setItem(KEY, JSON.stringify({ englishAI: true, pages: "scroll" }));
    const prefs = readPrefs();
    expect(prefs.pages).toBe("scroll");
    expect("englishAI" in prefs).toBe(false);
  });
});

describe("the Daily switch", () => {
  it("is on by default and keeps a stored off", () => {
    expect(readPrefs().daily).toBe(true);
    expect(DEFAULT_PREFS.daily).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ daily: false }));
    expect(readPrefs().daily).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ daily: "no" }));
    expect(readPrefs().daily).toBe(true);
  });
});

describe("the shared prefs", () => {
  const width = (narrow: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: narrow && query === "(max-width: 599px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  };
  const media = window.matchMedia;
  afterEach(() => {
    window.matchMedia = media;
  });

  it("justify follows the window width until it is chosen, on every mount", () => {
    width(true);
    const phone = renderHook(() => useReaderPrefs());
    expect(phone.result.current[0].justify).toBe(false);
    phone.unmount();
    width(false);
    const wide = renderHook(() => useReaderPrefs());
    expect(wide.result.current[0].justify).toBe(true);
    wide.unmount();
    // Chosen, it stays at any width.
    writePrefs({ ...readPrefs(), justify: false });
    expect(renderHook(() => useReaderPrefs()).result.current[0].justify).toBe(false);
  });

  it("a change made in one place shows in every other at once", () => {
    const a = renderHook(() => useReaderPrefs());
    const b = renderHook(() => useReaderPrefs());
    act(() => a.result.current[1]({ daily: false }));
    expect(b.result.current[0].daily).toBe(false);
    act(() => b.result.current[1]({ daily: true }));
    expect(a.result.current[0].daily).toBe(true);
  });
});
