/**
 * Back, overlay first: the system Back (Android's button or gesture) closes what is open on top
 * (a dialog, a menu, the word sheet, the More sheet, the tour); with nothing open it goes one
 * level up (a Settings section to the Settings list, a grammar topic to Grammar, a course unit
 * to its course), from a page with no level above to the start of the current tab (Today,
 * Library, Words or Practice; everything under More counts as Today), and from a tab's start it
 * leaves the app. A text goes back to where it was opened (textOrigin.ts). Back never walks through the pages visited before, but for the list of Settings,
 * which goes back to the page it was opened from.
 *
 * Overlays of the app say so with `useBackClose` while they are open; the last one opened is on
 * top. Dialogs, popovers and menus of `@app/ui` (Radix) are found in the page and closed with
 * Escape, as they would be from a keyboard: they always sit above the rest.
 */
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { readerReturnFor } from "../screens/reader/readerReturn.js";
import { isRightAfterLesson, practiceReturnFor } from "../screens/practiceReturn.js";
import { desktopBridge } from "../desktop/bridge.js";
import { textOrigin } from "./textOrigin.js";
import { backTransition, previousHref, stepsToLeave } from "./viewTransition.js";

type Close = () => void;

const stack: { close: Close; over?: boolean }[] = [];
const onStack = new Set<() => void>();
const stackChanged = () => onStack.forEach((l) => l());

/** Put a close action on top of the Back stack; returns its removal. */
export function pushBack(close: Close, { over = false } = {}): () => void {
  const entry = { close, over };
  stack.push(entry);
  stackChanged();
  return () => {
    const i = stack.lastIndexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    stackChanged();
  };
}

/** Nothing was put over `close` since, so Back would call it. */
export const isOnTop = (close: Close): boolean => stack.at(-1)?.close === close;

/** While `open`, Back calls `close` (the latest `close` given) before anything under it. `over`:
 *  it lies over the dialogs and sheets too (the tour), so Back takes it before them. */
export function useBackClose(open: boolean, close: Close, { over = false } = {}): void {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    return pushBack(() => latest.current(), { over });
  }, [open, over]);
}

/** The open Radix layers (dialog, popover, menu, select list), the topmost last. */
export function openLayers(): Element[] {
  return [
    ...document.querySelectorAll(
      [
        "[role='dialog'][data-state='open']",
        "[role='alertdialog'][data-state='open']",
        "[data-radix-popper-content-wrapper]",
      ].join(", "),
    ),
  ];
}

/** Something lies over the page, also on its way out, or nobody sees the page. */
const covered = (): boolean =>
  stack.length > 0 ||
  held.size > 0 ||
  document.visibilityState === "hidden" ||
  document.querySelector(
    "[role='dialog'], [role='alertdialog'], [data-radix-popper-content-wrapper]",
  ) !== null;

const held = new Set<object>();

/** While `on`, the page is not free (`usePageFree`): something comes over it that Back can't close
 *  yet, as the tour while it opens a text. */
export function useHoldPage(on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const hold = {};
    held.add(hold);
    stackChanged();
    return () => {
      held.delete(hold);
      stackChanged();
    };
  }, [on]);
}

/** How long the page has to be free, ms: what closed has then given the focus back. */
const FREE_MS = 150;

/** While `asked`: whether the page is free for something that opens by itself. */
export function usePageFree(asked: boolean): boolean {
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (!asked) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (covered()) {
        clearTimeout(timer);
        timer = undefined;
        setFree(false);
      } else timer ??= setTimeout(() => setFree(!covered()), FREE_MS);
    };
    look();
    const seen = new MutationObserver(look);
    seen.observe(document.body, { childList: true, subtree: true });
    onStack.add(look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
      onStack.delete(look);
      document.removeEventListener("visibilitychange", look);
      setFree(false);
    };
  }, [asked]);
  return free;
}

/** Close the topmost overlay; false when nothing is open. */
export function closeTopmost(): boolean {
  // What lies over everything goes first, also when a sheet under it joined the stack later.
  const over = [...stack].reverse().find((entry) => entry.over);
  if (over) {
    over.close();
    return true;
  }
  const layer = openLayers().at(-1);
  if (layer) {
    const from =
      document.activeElement && layer.contains(document.activeElement)
        ? document.activeElement
        : (layer.querySelector("[data-state='open']") ?? layer);
    from.dispatchEvent(
      // Cancelable, as a real key: the layer that takes it prevents its default, and that tells
      // the page under it to leave the key alone.
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  }
  const top = stack.at(-1);
  if (!top) return false;
  top.close();
  return true;
}

/** What one system Back did. */
export type BackResult = "overlay" | "up" | "tab" | "exit";

export type TabRoot = "/" | "/library" | "/words" | "/practice";

/** Where Back and a lesson's end lead for `from=today|library|words` (`read`: Library's old name). */
function fromRoot(from: unknown): "/" | "/library" | "/words" | null {
  if (from === "today") return "/";
  if (from === "words") return "/words";
  return from === "library" || from === "read" ? "/library" : null;
}

/** The start of the tab a page belongs to. */
export function tabRoot(pathname: string, search: Record<string, unknown> = {}): TabRoot {
  if (/^\/(library|import|read)(\/|$)/.test(pathname)) return "/library";
  if (/^\/(review|practice|lesson)(\/|$)/.test(pathname)) {
    const from = fromRoot(search.from);
    if (from) return from;
  }
  // A lesson by choice (?words=, ?start=1) goes back to Practice.
  if (pathname === "/practice" && (search.words || search.start)) return "/practice";
  return /^\/(words|review|practice)(\/|$)/.test(pathname) ? "/words" : "/";
}

/** Pages Back leaves the app from: a tab's start, the intro and the welcome steps. */
function isRoot(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/library" ||
    pathname === "/words" ||
    pathname === "/intro" ||
    pathname.startsWith("/welcome")
  );
}

interface LevelUp {
  to: string;
  search?: Record<string, unknown>;
  /** The address of the page this one was opened from, for the entry before. */
  href?: string;
}

/** Where a page goes one level up, or null when it has no level above (the tab's start then). */
export function levelUp(pathname: string, search: Record<string, unknown> = {}): LevelUp | null {
  if (pathname === "/settings" && search.section) return { to: "/settings" };
  if (pathname === "/intro" && search.from === "settings") return { to: "/settings" };
  const parts = pathname.split("/").filter(Boolean);
  const [area, id, sub] = parts;
  if (area === "grammar" && id) {
    // A topic opened from the reader goes back to the text, as it was.
    const fromReader = sub ? null : readerReturnFor(id);
    if (fromReader) return { to: `/read/${fromReader.textId}` };
    // A topic opened from a lesson goes back to the lesson.
    const fromPractice = sub ? null : practiceReturnFor(id);
    if (fromPractice) return { to: fromPractice.to, search: fromPractice.search };
    return { to: sub ? `/grammar/${id}` : "/grammar" };
  }
  if (area === "exam" && id) return { to: "/exam" };
  // Progress leads back to Today, as its own back link does.
  if (area === "progress") return { to: "/" };
  if (area === "route") return { to: "/progress" };
  if (area === "courses" && id)
    return { to: sub && id !== "import" ? `/courses/${id}` : "/courses" };
  if (area === "read" && id && sub) return { to: `/read/${id}` };
  if (area === "read" && id) {
    const from = textOrigin(decodeURIComponent(id));
    if (!from) return null;
    return { to: from.to, ...(from.search ? { search: from.search } : {}), href: from.href };
  }
  // Practice, Review and the day's lesson started elsewhere go back there.
  if ((area === "practice" || area === "review" || area === "lesson") && !id) {
    const from = typeof search.from === "string" ? search.from : "";
    const root = fromRoot(from);
    if (root) return { to: root };
    const [kind, ...rest] = from.split(":");
    const id = rest.join(":");
    if (id && kind === "text") return { to: `/read/${id}` };
    if (id && kind === "words") return { to: `/read/${id}/words` };
    if (id && kind === "done") return { to: `/read/${id}`, search: { done: "1" } };
  }
  return null;
}

/** One system Back: the topmost overlay, else a level up, else the start of the tab, else out. */
export function systemBack(
  location: string | { pathname: string; search?: Record<string, unknown> },
  nav: {
    toTab(root: TabRoot): void;
    exit(): void;
    up?(to: LevelUp): void;
    /** Back to the page before this one; false when the app opened here. */
    cameFrom?(): boolean;
  },
): BackResult {
  const { pathname, search } =
    typeof location === "string" ? { pathname: location, search: {} } : location;
  if (closeTopmost()) return "overlay";
  const up = nav.up ? levelUp(pathname, search) : null;
  if (up && nav.up) {
    nav.up(up);
    return "up";
  }
  // The list of Settings opens from anywhere, and goes back there.
  if (pathname === "/settings" && nav.cameFrom?.()) return "up";
  if (!isRoot(pathname)) {
    nav.toTab(tabRoot(pathname, search));
    return "tab";
  }
  nav.exit();
  return "exit";
}

/**
 * System Back through the router: a level up or a tab's start replaces the page (the app keeps
 * no history of its own) and slides back.
 */
export function routerBackNav(
  router: Pick<AnyRouter, "navigate"> & { history?: AnyRouter["history"] },
  exit: () => void,
): Parameters<typeof systemBack>[1] {
  const viewTransition = backTransition();
  const before = router.history ? previousHref(router.history) : undefined;
  return {
    toTab: (to) => void router.navigate({ to, replace: true, viewTransition }),
    up: ({ to, search, href }) => {
      // The list is the entry before: a replace would leave it there twice, and its own Back
      // would then lead to itself.
      if (to === "/settings" && before === to) return router.history?.back();
      if (href !== undefined && before === href) return router.history?.back();
      void router.navigate({ to, ...(search ? { search } : {}), replace: true, viewTransition });
    },
    cameFrom: () => {
      // On a tablet the pages of Settings stand between the list and the page it was opened from.
      const steps = router.history ? stepsToLeave(router.history, "/settings") : undefined;
      if (!router.history || !steps) return false;
      router.history.go(-steps);
      return true;
    },
    exit,
  };
}

/** Take the Android Back for the app on every screen, with or without the shell (no-op off Android). */
export function useSystemBack(): void {
  const router = useRouter();
  useEffect(() => {
    const back = desktopBridge()?.back;
    if (!back) return;
    return back.listen(() => {
      const loc = router.state.location;
      // From the page a lesson's link opened, to the lesson's own entry: there it goes on.
      if (isRightAfterLesson(loc.state)) {
        if (!closeTopmost()) router.history.back();
        return;
      }
      // Words is a tab's start, but a link on another page opened it: back to that page.
      if (loc.pathname === "/words" && loc.state.opened && router.history.canGoBack()) {
        if (!closeTopmost()) router.history.back();
        return;
      }
      systemBack(
        { pathname: loc.pathname, search: loc.search as Record<string, unknown> },
        routerBackNav(router, () => void back.exit().catch(() => {})),
      );
    });
  }, [router]);
}
