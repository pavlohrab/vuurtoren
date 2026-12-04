import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PREFS, prefsStyle, readPrefs } from "./readerPrefs.js";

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
