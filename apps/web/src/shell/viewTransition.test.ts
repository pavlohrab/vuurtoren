import { createMemoryHistory } from "@tanstack/react-router";
import { renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppRouter } from "../router.js";
import {
  backTransition,
  followHistory,
  forwardTransition,
  pageBefore,
  routerViewTransition,
  useFollowHistory,
  viewTransitionTypes,
} from "./viewTransition.js";

const at = (i: number) => ({ state: { __TSR_index: i } });

describe("view transition types", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a push is forward, a history back is back", () => {
    expect(viewTransitionTypes({ fromLocation: at(3), toLocation: at(4) })).toEqual(["forward"]);
    expect(viewTransitionTypes({ fromLocation: at(4), toLocation: at(3) })).toEqual(["back"]);
  });
  it("a replace (a filter, a search keystroke) has no transition", () => {
    expect(viewTransitionTypes({ fromLocation: at(4), toLocation: at(4) })).toBe(false);
  });
  it("a word's card on Words, which has an entry of its own, has none", () => {
    const words = (i: number) => ({ ...at(i), pathname: "/words" });
    expect(viewTransitionTypes({ fromLocation: words(3), toLocation: words(4) })).toBe(false);
    expect(viewTransitionTypes({ fromLocation: words(4), toLocation: words(3) })).toBe(false);
  });
  it("the first screen has no transition", () => {
    expect(viewTransitionTypes({ toLocation: at(0) })).toBe(false);
  });
  it("no transition at all where the browser has no transition types", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    expect(routerViewTransition()).toBe(false);
    vi.stubGlobal("CSS", { supports: () => true });
    expect(routerViewTransition()).toMatchObject({ types: expect.any(Function) });
  });
  it("a replace has no transition even when the router still holds an older screen", () => {
    // A <Navigate replace> while the tab's own screen loads: the router's last resolved screen
    // is the one before the tab, one index lower.
    vi.stubGlobal("CSS", { supports: () => true });
    let tell: (e: { action: { type: string } }) => void = () => {};
    const stop = followHistory({ subscribe: (cb) => ((tell = cb), () => {}) });
    const vt = routerViewTransition();
    if (!vt) throw new Error("no transition");
    tell({ action: { type: "REPLACE" } });
    expect(vt.types({ fromLocation: at(3), toLocation: at(4) })).toBe(false);
    tell({ action: { type: "PUSH" } });
    expect(vt.types({ fromLocation: at(3), toLocation: at(4) })).toEqual(["forward"]);
    stop();
  });
  it("knows the page shown before this one, however it was left", () => {
    type Told = Parameters<Parameters<Parameters<typeof followHistory>[0]["subscribe"]>[0]>[0];
    let tell!: (e: Told) => void;
    const entry = (href: string, i: number) => ({ href, state: { __TSR_index: i } });
    const stop = followHistory({
      location: entry("/library", 0),
      subscribe: (cb) => ((tell = cb), () => {}),
    });
    expect(pageBefore()).toBeUndefined();
    tell({ location: entry("/read/a", 1), action: { type: "PUSH" } });
    tell({ location: entry("/read/a?page=2", 1), action: { type: "REPLACE" } });
    expect(pageBefore()).toBe("/library");
    tell({ location: entry("/library", 0), action: { type: "BACK" } });
    expect(pageBefore()).toBe("/read/a");
    stop();
  });
  it("backTransition is off where the browser has no types", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    expect(backTransition()).toBe(false);
    vi.stubGlobal("CSS", { supports: () => true });
    const back = backTransition();
    if (!back) throw new Error("no transition");
    expect(back.types({ toLocation: { ...at(3), pathname: "/words" } })).toEqual(["back"]);
  });
  it("no slide when the page that comes is Today: it takes every press at once", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    const info = { fromLocation: at(4), toLocation: { ...at(3), pathname: "/" } };
    const vt = routerViewTransition();
    const back = backTransition();
    if (!vt || !back) throw new Error("no transition");
    expect(vt.types(info)).toBe(false);
    expect(back.types(info)).toBe(false);
  });
  it("forwardTransition is its twin, for a replace that goes on", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    expect(forwardTransition()).toBe(false);
    vi.stubGlobal("CSS", { supports: () => true });
    expect(forwardTransition()).toEqual({ types: ["forward"] });
  });
});

describe("following history", () => {
  it("a router not yet drawn still loads on navigate (no subscriber of ours)", async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/library"] }));
    expect(router.history.subscribers.size).toBe(0);
    await router.navigate({ to: "/settings" });
    expect(router.state.location.pathname).toBe("/settings");
  });
  it("follows from inside the tree: one subscriber under StrictMode, none after unmount", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const { unmount } = renderHook(() => useFollowHistory(history), { wrapper: StrictMode });
    expect(history.subscribers.size).toBe(1);
    unmount();
    expect(history.subscribers.size).toBe(0);
  });
});
