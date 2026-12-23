// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { dutchVoiceAvailable } from "./speech.js";

describe("dutchVoiceAvailable", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits once for the voices of a device that has none, and sees one that comes later", async () => {
    vi.useFakeTimers();
    const voices: { lang: string }[] = [];
    vi.stubGlobal("speechSynthesis", { getVoices: () => voices });
    const first = dutchVoiceAvailable();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await first).toBe(false);
    // No time passes here, so a second wait would never end.
    expect(await dutchVoiceAvailable()).toBe(false);
    voices.push({ lang: "nl-NL" });
    expect(await dutchVoiceAvailable()).toBe(true);
  });
});
