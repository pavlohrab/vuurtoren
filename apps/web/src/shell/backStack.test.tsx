import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog, LessonFrame, Sheet } from "@app/ui";
import { App } from "../App.js";
import { layout } from "./testLayout.js";
import { createMockServices } from "../services/mock.js";
import { rememberReader, takeReaderReturn } from "../screens/reader/readerReturn.js";
import {
  closeTopmost,
  levelUp,
  pushBack,
  routerBackNav,
  systemBack,
  tabRoot,
} from "./backStack.js";
import { tabOf } from "./pages.js";

afterEach(() => {
  Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
});

describe("Back, overlay first", () => {
  it("closes the last opened overlay first, then goes to the tab's start, then leaves", () => {
    const closed: string[] = [];
    const nav = { toTab: vi.fn(), exit: vi.fn() };
    const offSheet = pushBack(() => closed.push("sheet"));
    const offTour = pushBack(() => closed.push("tour"));
    expect(systemBack("/read/t1", nav)).toBe("overlay");
    offTour();
    expect(systemBack("/read/t1", nav)).toBe("overlay");
    offSheet();
    expect(closed).toEqual(["tour", "sheet"]);
    expect(nav.toTab).not.toHaveBeenCalled();
    expect(systemBack("/read/t1", nav)).toBe("tab");
    expect(nav.toTab).toHaveBeenLastCalledWith("/library");
    expect(systemBack("/", nav)).toBe("exit");
    expect(nav.exit).toHaveBeenCalledOnce();
  });

  it("knows which tab a page belongs to; More's pages count as Today", () => {
    expect(tabRoot("/grammar/word-order")).toBe("/");
    expect(tabRoot("/settings")).toBe("/");
    expect(tabRoot("/read/t1/words")).toBe("/library");
    expect(tabRoot("/review")).toBe("/words");
    expect(tabRoot("/practice")).toBe("/words");
    expect(tabRoot("/words")).toBe("/words");
    const nav = { toTab: vi.fn(), exit: vi.fn() };
    expect(systemBack("/review", nav)).toBe("tab");
    expect(nav.toTab).toHaveBeenLastCalledWith("/words");
    expect(systemBack("/words", nav)).toBe("exit");
  });

  it("closes an open dialog (Radix layer) with Escape before the app's own overlays", () => {
    const sheet = vi.fn();
    const off = pushBack(sheet);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.dataset.state = "open";
    const escaped = vi.fn();
    document.body.append(dialog);
    document.addEventListener("keydown", (e) => e.key === "Escape" && escaped(), { once: true });
    try {
      expect(closeTopmost()).toBe(true);
      expect(escaped).toHaveBeenCalledOnce();
      expect(sheet).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
      off();
    }
    expect(closeTopmost()).toBe(false);
  });

  it.each(["a sheet", "a dialog"])("over a lesson it closes %s and stays in the lesson", (what) => {
    const leave = vi.fn();
    function Lesson() {
      const [open, setOpen] = useState(true);
      return (
        <LessonFrame label="A lesson" top={null} onLeave={leave}>
          <p>The task</p>
          {what === "a sheet" ? (
            <Sheet kind="menu" open={open} onOpenChange={setOpen} label="A word">
              <button type="button">One</button>
            </Sheet>
          ) : (
            <Dialog open={open} onOpenChange={setOpen} title="A word">
              <button type="button">One</button>
            </Dialog>
          )}
        </LessonFrame>
      );
    }
    render(<Lesson />);
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open");
    act(() => void expect(closeTopmost()).toBe(true));
    expect(document.querySelector("[role=dialog][data-state=open]")).toBeNull();
    expect(leave).not.toHaveBeenCalled();
  });

  it("listens to Android Back through the app bridge while mounted", async () => {
    let fire: ((e: { canGoBack: boolean }) => void) | null = null;
    const unlisten = vi.fn();
    const exit = vi.fn(() => Promise.resolve());
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      configurable: true,
      value: {
        back: {
          listen: (fn: typeof fire) => {
            fire = fn;
            return unlisten;
          },
          exit,
        },
      },
    });
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    const { unmount } = render(
      <App services={createMockServices({ latencyMs: 0 })} history={history} />,
    );
    await waitFor(() => expect(fire).not.toBeNull());
    act(() => fire!({ canGoBack: true }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(exit).not.toHaveBeenCalled();
    act(() => fire!({ canGoBack: true }));
    expect(exit).toHaveBeenCalledOnce();
    unmount();
    expect(unlisten).toHaveBeenCalled();
  });
});

describe("the More sheet", () => {
  it("closes on Back, on choosing an item, and does not come back after going back", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    layout("phone");
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const user = userEvent.setup();
    const more = await screen.findByRole("button", { name: "More" });
    await user.click(more);
    expect(screen.getByRole("dialog", { name: "More" })).toBeVisible();
    // System Back closes the sheet (and nothing else), focus returns to its button.
    act(() => void systemBack("/", { toTab: () => {}, exit: () => {} }));
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    expect(more).toHaveFocus();
    expect(history.location.pathname).toBe("/");
    // Choose Grammar, then go back: the sheet stays closed.
    await user.click(more);
    await user.click(screen.getByRole("link", { name: "Grammar" }));
    await waitFor(() => expect(history.location.pathname).toBe("/grammar"));
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    act(() => history.back());
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
  });

  it("stays when Back or Esc closes the command menu over it", async () => {
    layout("phone");
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/"] })}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "More" }));
    const palette = () => screen.queryByRole("dialog", { name: "Command menu" });
    for (const close of [() => act(() => void closeTopmost()), () => user.keyboard("{Escape}")]) {
      await user.keyboard("{Control>}k{/Control}");
      await waitFor(() => expect(palette()).not.toBeNull());
      await close();
      expect(palette()).toBeNull();
      expect(screen.getByRole("dialog", { name: "More" })).toBeVisible();
    }
  });

  it("goes one level up before the tab's start: a Settings section to the list", () => {
    const up = vi.fn();
    const nav = { toTab: vi.fn(), exit: vi.fn(), up };
    expect(systemBack({ pathname: "/settings", search: { section: "devices" } }, nav)).toBe("up");
    expect(up).toHaveBeenCalledWith({ to: "/settings" });
    expect(systemBack({ pathname: "/settings", search: {} }, nav)).toBe("tab");
    expect(nav.toTab).toHaveBeenCalledWith("/");
  });

  it("the Settings list goes back to where the person came from", () => {
    const nav = { toTab: vi.fn(), exit: vi.fn(), up: vi.fn(), cameFrom: vi.fn(() => true) };
    expect(systemBack({ pathname: "/settings", search: {} }, nav)).toBe("up");
    expect(nav.cameFrom).toHaveBeenCalledTimes(1);
    // Opened first of all, it has nowhere to go back to: the tab's start.
    nav.cameFrom.mockReturnValue(false);
    expect(systemBack({ pathname: "/settings", search: {} }, nav)).toBe("tab");
    expect(nav.toTab).toHaveBeenCalledWith("/");
    // No other page walks through the pages before it.
    expect(systemBack({ pathname: "/exam", search: {} }, nav)).toBe("tab");
    expect(nav.cameFrom).toHaveBeenCalledTimes(2);
  });

  it("Android's Back: a page to the list, the list to Library, where Settings was opened", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: ["/library"] });
    render(<App services={services} history={history} />);
    await screen.findAllByRole("link");
    const router = {
      history,
      navigate: async (o: { to: string }) => history.replace(o.to),
    } as unknown as Parameters<typeof routerBackNav>[0];
    const press = () => {
      const { pathname, search } = new URL(history.location.href, "http://app");
      const at = { pathname, search: Object.fromEntries(new URLSearchParams(search)) };
      act(() => void systemBack(at, routerBackNav(router, vi.fn())));
    };
    act(() => history.push("/settings"));
    act(() => history.push("/settings?section=data"));
    press();
    await waitFor(() => expect(history.location.href).toBe("/settings"));
    press();
    await waitFor(() => expect(history.location.href).toBe("/library"));
  });

  it("Android's Back on a tablet: past the pages of Settings opened in between, to Library", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: ["/library"] });
    render(<App services={services} history={history} />);
    await screen.findAllByRole("link");
    const router = {
      history,
      navigate: async (o: { to: string }) => history.replace(o.to),
    } as unknown as Parameters<typeof routerBackNav>[0];
    const press = () => {
      const { pathname, search } = new URL(history.location.href, "http://app");
      const at = { pathname, search: Object.fromEntries(new URLSearchParams(search)) };
      act(() => void systemBack(at, routerBackNav(router, vi.fn())));
    };
    for (const to of ["/settings", "/settings?section=reading", "/settings?section=data"])
      act(() => history.push(to));
    press();
    await waitFor(() => expect(history.location.href).toBe("/settings"));
    press();
    await waitFor(() => expect(history.location.href).toBe("/library"));
  });

  it("knows the level above each page", () => {
    expect(levelUp("/grammar/word-order")).toEqual({ to: "/grammar" });
    expect(levelUp("/grammar/word-order/practice")).toEqual({ to: "/grammar/word-order" });
    expect(levelUp("/progress")).toEqual({ to: "/" });
    expect(levelUp("/route")).toEqual({ to: "/progress" });
    expect(tabOf("/route")).toBe("today");
    expect(levelUp("/exam/reading")).toEqual({ to: "/exam" });
    expect(levelUp("/courses/c1/u2")).toEqual({ to: "/courses/c1" });
    expect(levelUp("/courses/c1")).toEqual({ to: "/courses" });
    expect(levelUp("/courses/import")).toEqual({ to: "/courses" });
    expect(levelUp("/read/t1/words")).toEqual({ to: "/read/t1" });
    expect(levelUp("/read/t1")).toBeNull();
    expect(levelUp("/settings")).toBeNull();
    expect(levelUp("/words/all")).toBeNull();
  });

  it("the id of a text keeps its own colons", () => {
    expect(levelUp("/lesson", { from: "words:story:nl:de-kat" })).toEqual({
      to: "/read/story:nl:de-kat/words",
    });
    expect(levelUp("/practice", { from: "text:story:nl:de-kat" })).toEqual({
      to: "/read/story:nl:de-kat",
    });
  });

  it("Practice and Review started from Library or a text go back there, else to Words", () => {
    expect(levelUp("/practice", { from: "read" })).toEqual({ to: "/library" });
    expect(levelUp("/review", { from: "read" })).toEqual({ to: "/library" });
    expect(levelUp("/practice", { from: "text:t1" })).toEqual({ to: "/read/t1" });
    // A lesson from a text's words, or from its end screen, goes back there.
    expect(levelUp("/practice", { from: "words:t1" })).toEqual({ to: "/read/t1/words" });
    expect(levelUp("/practice", { from: "done:t1" })).toEqual({
      to: "/read/t1",
      search: { done: "1" },
    });
    expect(levelUp("/practice")).toBeNull();
    expect(tabRoot("/review")).toBe("/words");
  });
});

describe("Back from a grammar topic the reader opened", () => {
  afterEach(() => sessionStorage.clear());
  const saved = {
    textId: "t1",
    segment: 2,
    selected: 14,
    focusTopic: null,
    topic: "separable-verbs",
  };

  it("goes back to the text, not to Grammar", () => {
    rememberReader(saved);
    expect(levelUp("/grammar/separable-verbs")).toEqual({ to: "/read/t1" });
  });

  it("only for the topic the reader opened", () => {
    rememberReader(saved);
    expect(levelUp("/grammar/inversion")).toEqual({ to: "/grammar" });
  });

  it("the reader takes its place once, for its own text", () => {
    rememberReader(saved);
    expect(takeReaderReturn("t2")).toBeNull();
    expect(takeReaderReturn("t1")).toEqual(saved);
    expect(takeReaderReturn("t1")).toBeNull();
  });
});

describe("system Back slides back", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("to a level up or to a tab start, as a replace with the back type", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    const router = { navigate: vi.fn() };
    const nav = routerBackNav(router, vi.fn());
    nav.toTab("/");
    nav.up!({ to: "/settings" });
    expect(router.navigate).toHaveBeenCalledTimes(2);
    for (const [arg] of router.navigate.mock.calls) {
      expect(arg).toMatchObject({ replace: true });
      const { types } = arg.viewTransition as { types: (i: object) => unknown };
      expect(types({ toLocation: { pathname: "/settings" } })).toEqual(["back"]);
    }
  });
});

it("a lesson from a tile of Words goes back to Words", () => {
  expect(levelUp("/lesson", { more: "1", from: "words" })).toEqual({ to: "/words" });
  expect(levelUp("/practice", { words: "a", start: "1", from: "words" })).toEqual({ to: "/words" });
});
