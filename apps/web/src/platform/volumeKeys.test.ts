import { afterEach, describe, expect, it, vi } from "vitest";
import { say } from "../audio/play.js";
import { hasVolumeKeys, takeVolumeKeys } from "./volumeKeys.js";

afterEach(() => {
  delete window.VuurtorenKeys;
  delete window.__vuurtorenVolumeKey;
});

describe("volume keys", () => {
  it("are not there outside the Android app", () => {
    expect(hasVolumeKeys()).toBe(false);
    const give = takeVolumeKeys(() => {});
    expect(window.__vuurtorenVolumeKey).toBeUndefined();
    expect(() => give()).not.toThrow();
  });

  it("are taken while the reader wants them, and given back", () => {
    const setVolumeKeys = vi.fn();
    window.VuurtorenKeys = { setVolumeKeys };
    expect(hasVolumeKeys()).toBe(true);
    const turns: number[] = [];
    const give = takeVolumeKeys((d) => turns.push(d));
    expect(setVolumeKeys).toHaveBeenLastCalledWith(true);
    window.__vuurtorenVolumeKey?.(1);
    window.__vuurtorenVolumeKey?.(-1);
    expect(turns).toEqual([1, -1]);
    give();
    expect(setVolumeKeys).toHaveBeenLastCalledWith(false);
    expect(window.__vuurtorenVolumeKey).toBeUndefined();
  });

  it("a held key turns one page", () => {
    window.VuurtorenKeys = { setVolumeKeys: vi.fn() };
    const turns: number[] = [];
    const give = takeVolumeKeys((d) => turns.push(d));
    window.__vuurtorenVolumeKey?.(1, 0);
    window.__vuurtorenVolumeKey?.(1, 1);
    window.__vuurtorenVolumeKey?.(1, 2);
    expect(turns).toEqual([1]);
    give();
  });

  it("an older app without the repeat count still turns", () => {
    window.VuurtorenKeys = { setVolumeKeys: vi.fn() };
    const turns: number[] = [];
    const give = takeVolumeKeys((d) => turns.push(d));
    window.__vuurtorenVolumeKey?.(-1);
    window.__vuurtorenVolumeKey?.(-1);
    expect(turns).toEqual([-1, -1]);
    give();
  });

  it("go back to the volume while a word is said", async () => {
    const setVolumeKeys = vi.fn();
    window.VuurtorenKeys = { setVolumeKeys };
    const give = takeVolumeKeys(() => {});
    let end: (() => void) | null = null;
    const playing = say({ clip: "a" }, 1, {
      clip: async () => new Blob(["x"]),
      playBlob: () => new Promise<void>((r) => (end = r)),
      speak: async () => false,
    });
    await vi.waitFor(() => expect(end).not.toBeNull());
    expect(setVolumeKeys).toHaveBeenLastCalledWith(false);
    end!();
    await playing;
    expect(setVolumeKeys).toHaveBeenLastCalledWith(true);
    give();
    expect(setVolumeKeys).toHaveBeenLastCalledWith(false);
  });
});
