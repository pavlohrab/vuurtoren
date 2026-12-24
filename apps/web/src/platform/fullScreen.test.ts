import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onFullScreenLeft, setFullScreen } from "./fullScreen.js";

const tick = () => new Promise<void>((r) => setTimeout(r));

describe("full screen in a browser", () => {
  let on: Element | null = null;
  /** What the browser still has to do: it changes a moment after it was asked. */
  let asked: (() => void)[] = [];
  const ask = (el: Element | null) =>
    new Promise<void>((done) =>
      asked.push(() => {
        on = el;
        document.dispatchEvent(new Event("fullscreenchange"));
        done();
      }),
    );
  const answer = async () => {
    asked.shift()?.();
    await tick();
  };
  beforeEach(() => {
    on = null;
    asked = [];
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => on });
    document.documentElement.requestFullscreen = () => ask(document.documentElement);
    document.exitFullscreen = () => ask(null);
  });
  afterEach(() => {
    Reflect.deleteProperty(document, "fullscreenElement");
    Reflect.deleteProperty(document, "exitFullscreen");
    Reflect.deleteProperty(document.documentElement, "requestFullscreen");
  });

  it("asked on and off before the browser answered, it ends off", async () => {
    setFullScreen(true);
    setFullScreen(false);
    await answer();
    await answer();
    expect(on).toBeNull();
    expect(asked).toHaveLength(0);
  });

  it("off and on again at once is not taken for the reader leaving it", async () => {
    setFullScreen(true);
    await answer();
    setFullScreen(false);
    setFullScreen(true);
    const left = vi.fn();
    const stop = onFullScreenLeft(left);
    await answer();
    await answer();
    expect(on).not.toBeNull();
    expect(left).not.toHaveBeenCalled();
    // The browser's own Esc.
    on = null;
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(left).toHaveBeenCalledOnce();
    stop();
    setFullScreen(false);
  });
});

describe("full screen in the computer app", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the window made small by the system counts as leaving it", async () => {
    let full = false;
    vi.stubGlobal("__VUURTOREN_DESKTOP__", {
      fullscreen: async () => {},
      isFullscreen: async () => full,
    });
    const left = vi.fn();
    const stop = onFullScreenLeft(left);
    // Resized on its way to full screen: it was not full yet.
    window.dispatchEvent(new Event("resize"));
    await tick();
    full = true;
    window.dispatchEvent(new Event("resize"));
    await tick();
    expect(left).not.toHaveBeenCalled();
    full = false;
    window.dispatchEvent(new Event("resize"));
    await tick();
    expect(left).toHaveBeenCalledOnce();
    stop();
  });
});
