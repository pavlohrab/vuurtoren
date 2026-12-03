/** M14 (review 3 Dec): the browser's bar colour follows the app's theme, not only the phone's. */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { initTheme, useTheme } from "./theme.js";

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
