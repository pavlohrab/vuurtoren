/**
 * A person who leaves a page that is still loading: Firefox stops the files that are still coming
 * and reports each as one that failed (public/boot.js, src/start.ts).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "../public/boot.js"), "utf8");
type Page = EventTarget & { __vuurtorenBootFailed: () => void };
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const leave = (on: EventTarget) => on.dispatchEvent(new Event("beforeunload"));
const back = (on: EventTarget, persisted: boolean) =>
  on.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
const fakeLocation = () => ({ pathname: "/", reload: vi.fn(), replace: vi.fn() });

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("boot.js", () => {
  function boot() {
    const page = new EventTarget() as Page;
    const at = fakeLocation();
    // The script as the page runs it, with a window and an address of its own.
    new Function("window", "location", source)(page, at);
    return { page, at };
  }

  it("does nothing about a file that fails because the page is left", async () => {
    const { page, at } = boot();
    leave(page);
    await advance(600);
    page.__vuurtorenBootFailed();
    await advance(5000);
    expect(at.reload).not.toHaveBeenCalled();
    expect(at.replace).not.toHaveBeenCalled();
  });

  it("handles that failure when the page was not left after all", async () => {
    const { page, at } = boot();
    leave(page);
    page.__vuurtorenBootFailed();
    await advance(20_000);
    expect(at.reload).toHaveBeenCalledTimes(1);
  });

  it("handles a failure that comes long after leaving was cancelled", async () => {
    const { page, at } = boot();
    leave(page);
    await advance(20_000);
    expect(at.reload).not.toHaveBeenCalled();
    page.__vuurtorenBootFailed();
    expect(at.reload).toHaveBeenCalledTimes(1);
  });

  it("handles a failure at once when the page comes back from the back cache", () => {
    const { page, at } = boot();
    leave(page);
    page.__vuurtorenBootFailed();
    back(page, false);
    expect(at.reload).not.toHaveBeenCalled();
    back(page, true);
    expect(at.reload).toHaveBeenCalledTimes(1);
  });
});

describe("start.ts without boot.js", () => {
  async function start() {
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const at = fakeLocation();
    vi.stubGlobal("location", at);
    let fail!: () => void;
    Object.assign(window, {
      __vuurtorenBootStyles: new Promise<void>((_, no) => (fail = () => no(new Error("gone")))),
    });
    await import("./start.js");
    return {
      at,
      async fail() {
        fail();
        await advance(0);
      },
    };
  }
  afterEach(() => Reflect.deleteProperty(window, "__vuurtorenBootStyles"));

  it("goes to the offline page when the app does not load", async () => {
    const { at, fail } = await start();
    await fail();
    expect(at.replace).toHaveBeenCalledWith("/offline.html");
  });

  it("stays on the way when the page is left, and goes if it was not", async () => {
    const { at, fail } = await start();
    leave(window);
    await fail();
    expect(at.replace).not.toHaveBeenCalled();
    await advance(20_000);
    expect(at.replace).toHaveBeenCalledWith("/offline.html");
  });
});
