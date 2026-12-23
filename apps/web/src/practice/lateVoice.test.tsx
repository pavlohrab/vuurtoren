// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dutchVoiceAvailable, useDutchVoice } from "./speech.js";

/** A device whose voices come when `arrive` is called. */
function device() {
  const voices: { lang: string }[] = [];
  const speech = Object.assign(new EventTarget(), { getVoices: () => voices });
  vi.stubGlobal("speechSynthesis", speech);
  return (lang = "nl-NL") => {
    voices.push({ lang });
    speech.dispatchEvent(new Event("voiceschanged"));
  };
}

/** The screens of one session: they share what is known about the voice. */
function session() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return () => renderHook(() => useDutchVoice(), { wrapper });
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("a Dutch voice that comes late", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** What the number of words reads, as `canHear` in live.ts does; it must not wait here. */
  const counted = async () => {
    let said: boolean | undefined;
    void dutchVoiceAvailable().then((ok) => (said = ok));
    await pass(1);
    return said;
  };

  it.each([
    ["at once", 0],
    ["after 1.5 s", 1500],
    ["after 20 s", 20_000],
  ])("%s: an open screen, the next screen and the number all have it", async (_name, at) => {
    const arrive = device();
    const open = session();
    if (at === 0) arrive();
    // The number is asked for at the start of the app, and uses up the one wait.
    const first = dutchVoiceAvailable();
    const screen = open();
    await pass(at === 0 ? 1 : 1200);
    expect(await first).toBe(at === 0);
    expect(screen.result.current).toBe(at === 0);
    expect(await counted()).toBe(at === 0);
    if (at > 0) {
      await pass(at - 1200);
      expect(screen.result.current).toBe(false);
      await act(async () => arrive());
      await pass(1);
    }
    expect(screen.result.current).toBe(true);
    expect(await counted()).toBe(true);
    expect(open().result.current).toBe(true);
  });

  it("while no screen was open: the next one has it from its first look", async () => {
    const arrive = device();
    const open = session();
    const before = open();
    await pass(1001);
    expect(before.result.current).toBe(false);
    before.unmount();
    arrive();
    expect(await counted()).toBe(true);
    expect(open().result.current).toBe(true);
  });

  it("after voices of other languages", async () => {
    const arrive = device();
    const screen = session()();
    await pass(200);
    await act(async () => arrive("en-US"));
    await pass(1);
    expect(screen.result.current).toBe(false);
    await pass(3000);
    await act(async () => arrive());
    await pass(1);
    expect(screen.result.current).toBe(true);
    expect(await counted()).toBe(true);
  });

  it("never: both say no, and only the first look waits", async () => {
    device();
    const open = session();
    const screen = open();
    await pass(1001);
    expect(screen.result.current).toBe(false);
    await pass(60_000);
    expect(screen.result.current).toBe(false);
    expect(await counted()).toBe(false);
    const next = open();
    await pass(1);
    expect(next.result.current).toBe(false);
  });
});
