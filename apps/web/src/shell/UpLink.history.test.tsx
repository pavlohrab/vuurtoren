import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpLink } from "./UpLink.js";
import { routerViewTransition, useFollowHistory } from "./viewTransition.js";

/** A library at /library, a reader with Back to library, and settings, on an in-memory history. */
function app(first: string) {
  vi.stubGlobal("CSS", { supports: () => true });
  const slides: unknown[] = [];
  Object.assign(document, {
    startViewTransition: (p: { update: () => unknown; types: unknown }) => {
      slides.push(p.types);
      const done = Promise.resolve(p.update());
      return { updateCallbackDone: done, finished: done, ready: done };
    },
  });
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/library", component: () => <p>Library</p> }),
    createRoute({
      getParentRoute: () => root,
      path: "/settings",
      component: () => <p>Settings</p>,
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/read/$textId",
      component: () => <UpLink to="/library">Back to library</UpLink>,
    }),
  ]);
  const history = createMemoryHistory({ initialEntries: [first] });
  const router = createRouter({
    routeTree,
    history,
    defaultViewTransition: routerViewTransition(),
  });
  function App() {
    useFollowHistory(router.history);
    return <RouterProvider router={router} />;
  }
  render(<App />);
  return { router, history, slides };
}

/** Open the reader from `first`, then press Back to library. */
async function upFromReader(first: string) {
  const a = app(first);
  await act(() => a.router.navigate({ to: "/read/$textId", params: { textId: "1" } }));
  await screen.findByText("Back to library");
  a.slides.length = 0;
  await act(async () => {
    fireEvent.click(screen.getByText("Back to library"));
    await new Promise((r) => setTimeout(r, 20));
  });
  await screen.findByText("Library");
  return a;
}

describe("UpLink and history", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });
  it("goes history back when the entry before is its target, adding no entry", async () => {
    const { history, slides } = await upFromReader("/library");
    expect(history.length).toBe(2);
    expect(history.location.state.__TSR_index).toBe(0);
    expect(slides).toEqual([["back"]]);
  });
  it("replaces the screen when the entry before is somewhere else", async () => {
    const { history, slides } = await upFromReader("/settings");
    expect(history.length).toBe(2);
    expect(history.location.state.__TSR_index).toBe(1);
    expect(history.location.pathname).toBe("/library");
    expect(slides).toEqual([["back"]]);
  });
});
