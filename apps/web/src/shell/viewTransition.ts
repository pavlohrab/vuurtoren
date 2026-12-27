/**
 * Screen changes (View Transitions API, with types): a push slides forward, a history back
 * slides back, and a replace (a tab, a filter, a search keystroke) changes at once. A browser
 * without view-transition types gets no transition at all, never the old whole-page cross-fade.
 * The motion itself is in styles.css (`:active-view-transition-type`).
 */
import { useEffect } from "react";

interface At {
  state: { __TSR_index?: number };
  pathname?: string;
}

/**
 * While a view transition runs, every press goes to the page's root. Today has the day's button
 * where the thumb waits after a lesson, so it comes without a slide.
 */
const TODAY = "/";

/** The transition's type from the history index: up is forward, down is back, same is none. */
export function viewTransitionTypes(info: { fromLocation?: At; toLocation: At }): string[] | false {
  const from = info.fromLocation?.state.__TSR_index;
  const to = info.toLocation.state.__TSR_index;
  if (info.toLocation.pathname === TODAY) return false;
  // Only a word's card is a step of the history within Words, and it moves by itself.
  if (info.toLocation.pathname === "/words" && info.fromLocation?.pathname === "/words")
    return false;
  if (from === undefined || to === undefined || from === to) return false;
  return to > from ? ["forward"] : ["back"];
}

/** The browser can style a view transition by its type. */
function typesSupported(): boolean {
  return (
    typeof CSS !== "undefined" && !!CSS.supports?.("selector(:active-view-transition-type(a))")
  );
}

/** The last history action (PUSH, REPLACE, BACK, FORWARD, GO), from `followHistory`. */
let lastAction: string | undefined;

/** The page came with a step in the history, so it stands where the person left it. */
export const isStepBack = (): boolean =>
  lastAction === "BACK" || lastAction === "FORWARD" || lastAction === "GO";

/**
 * Remembers each history action. A replace that runs while the screen before it still loads
 * (a `<Navigate replace>` from Words' home) finds the router's last screen one index lower,
 * so the index alone would call it a push. Also keeps the trail of entries for `previousHref`,
 * and the page before for `pageBefore`.
 */
export function followHistory(history: Followed): () => void {
  trail = [];
  here = before = undefined;
  if (history.location) note(history.location);
  return history.subscribe(({ action, location }) => {
    lastAction = action.type;
    if (location) note(location, action.type === "PUSH");
  });
}

interface Followed {
  location?: Entry;
  subscribe: (cb: (e: { location?: Entry; action: { type: string } }) => void) => () => void;
}

/**
 * `followHistory` while the app is drawn, next to RouterProvider. Never from outside the tree:
 * a router whose history has no subscriber loads on navigate by itself, and one we left behind
 * would stop that.
 */
export function useFollowHistory(history: Followed): void {
  useEffect(() => followHistory(history), [history]);
}

/** Each history entry's href by its index, as far as this page has seen them. */
let trail: (string | undefined)[] = [];

/** The path of the page on the screen, and of the one shown before it. */
let here: string | undefined;
let before: string | undefined;

/** The path of the page shown before this one, whether a link, Back or a replace left it. */
export const pageBefore = (): string | undefined => before;

interface Entry {
  href: string;
  state: { __TSR_index?: number };
}

/** Notes an entry; a push drops the entries it cut off. */
function note({ href, state }: Entry, push = false): void {
  const path = href.split(/[?#]/)[0];
  if (path !== here) [before, here] = [here, path];
  const i = state.__TSR_index;
  if (i === undefined) return;
  if (push) trail.length = i;
  trail[i] = href;
}

/** The href of the entry before this one, when this page has seen it (not after a reload). */
export function previousHref(history: { location: Entry }): string | undefined {
  const i = history.location.state.__TSR_index;
  return i ? trail[i - 1] : undefined;
}

/** How many entries back the last page outside `path` is, or undefined when there is none. */
export function stepsToLeave(history: { location: Entry }, path: string): number | undefined {
  const i = history.location.state.__TSR_index ?? 0;
  for (let n = 1; n <= i; n++) {
    const href = trail[i - n];
    if (href === undefined) return undefined;
    if (href.split(/[?#]/)[0] !== path) return n;
  }
  return undefined;
}

/**
 * How many entries back `path` is, when it is the page that this one was opened from. Entries of
 * this page itself, such as one with a card open, are passed over.
 */
export function stepsBackTo(history: { location: Entry }, path: string): number | undefined {
  const pathOf = (href: string) => href.split(/[?#]/)[0]!;
  const steps = stepsToLeave(history, pathOf(history.location.href));
  if (steps === undefined) return undefined;
  const href = trail[(history.location.state.__TSR_index ?? 0) - steps];
  return href !== undefined && pathOf(href) === path ? steps : undefined;
}

type Types = (info: Parameters<typeof viewTransitionTypes>[0]) => string[] | false;

/** The router's default: typed transitions where the browser has them, none elsewhere. */
export function routerViewTransition(): false | { types: Types } {
  if (!typesSupported()) return false;
  return { types: (info) => (lastAction === "REPLACE" ? false : viewTransitionTypes(info)) };
}

/**
 * For a Back control: the screen slides back. False where the browser has no types, since an
 * object there would bring back the old cross-fade.
 */
export function backTransition(): false | { types: Types } {
  if (!typesSupported()) return false;
  return { types: (info) => (info.toLocation.pathname === TODAY ? false : ["back"]) };
}

/** For a replace that goes on to the next page, which would change at once by itself. */
export function forwardTransition(): false | { types: ["forward"] } {
  return typesSupported() ? { types: ["forward"] } : false;
}
