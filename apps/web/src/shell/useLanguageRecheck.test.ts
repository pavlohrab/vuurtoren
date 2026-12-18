import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDegraded,
  degradedEntries,
  reportDegraded,
  resetDegraded,
} from "../services/degraded.js";
import { RECHECK_MS, useLanguageRecheck } from "./useLanguageRecheck.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  resetDegraded();
});

describe("asking the language server again while it is reported away", () => {
  it("asks only while an outage stands, and stops once it is over", async () => {
    const languageHealth = vi.fn(async () => {
      clearDegraded("nlp");
      return { where: "server" as const, url: "u", health: { status: "ok", version: "1" } };
    });
    renderHook(() => useLanguageRecheck({ languageHealth }));
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
    expect(languageHealth).not.toHaveBeenCalled();

    // A scan made away from the server reported it; the server is back now.
    act(() => reportDegraded("nlp", "away"));
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    expect(languageHealth).toHaveBeenCalledTimes(1);
    expect(degradedEntries()).toEqual([]);

    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
    expect(languageHealth).toHaveBeenCalledTimes(1);
  });

  it("keeps asking while the server stays away", async () => {
    const languageHealth = vi.fn(async () => ({
      where: "server" as const,
      url: "u",
      error: "Failed to fetch",
    }));
    renderHook(() => useLanguageRecheck({ languageHealth }));
    act(() => reportDegraded("nlp", "away"));
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
    expect(languageHealth).toHaveBeenCalledTimes(3);
    expect(degradedEntries().map((e) => e.source)).toEqual(["nlp"]);
  });

  it("asks at once when the app comes back into view", async () => {
    const languageHealth = vi.fn(async () => ({ where: "server" as const, url: "u", error: "x" }));
    renderHook(() => useLanguageRecheck({ languageHealth }));
    act(() => reportDegraded("nlp", "away"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(languageHealth).toHaveBeenCalledTimes(1);
  });

  it("does not ask again while an answer is still on its way", async () => {
    let answer: (v: { where: "server"; url: string; error: string }) => void = () => undefined;
    const languageHealth = vi.fn(
      () =>
        new Promise<{ where: "server"; url: string; error: string }>((resolve) => {
          answer = resolve;
        }),
    );
    renderHook(() => useLanguageRecheck({ languageHealth }));
    act(() => reportDegraded("nlp", "away"));
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    expect(languageHealth).toHaveBeenCalledTimes(1);

    // The app comes back into view while the timer's request still waits for its 8 s.
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(languageHealth).toHaveBeenCalledTimes(1);

    await act(async () => answer({ where: "server", url: "u", error: "x" }));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(languageHealth).toHaveBeenCalledTimes(2);
  });
});
