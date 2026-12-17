/**
 * Screen changes (View Transitions API, with types): a push slides forward, a history back
 * slides back, and a replace (a tab, a filter, a search keystroke) changes at once. A browser
 * without view-transition types gets no transition at all, never the old whole-page cross-fade.
 * The motion itself is in styles.css (`:active-view-transition-type`).
 */

interface At {
  state: { __TSR_index?: number };
}

/** The transition's type from the history index: up is forward, down is back, same is none. */
export function viewTransitionTypes(info: { fromLocation?: At; toLocation: At }): string[] | false {
  const from = info.fromLocation?.state.__TSR_index;
  const to = info.toLocation.state.__TSR_index;
  if (from === undefined || to === undefined || from === to) return false;
  return to > from ? ["forward"] : ["back"];
}

/** The browser can style a view transition by its type. */
export function typesSupported(): boolean {
  return (
    typeof CSS !== "undefined" && !!CSS.supports?.("selector(:active-view-transition-type(a))")
  );
}

/** The last history action (PUSH, REPLACE, BACK, FORWARD, GO), from `followHistory`. */
let lastAction: string | undefined;

/**
 * Remembers each history action. A replace that runs while the screen before it still loads
 * (a `<Navigate replace>` from Words' home) finds the router's last screen one index lower,
 * so the index alone would call it a push.
 */
export function followHistory(history: {
  subscribe: (cb: (e: { action: { type: string } }) => void) => () => void;
}): () => void {
  return history.subscribe(({ action }) => {
    lastAction = action.type;
  });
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
export function backTransition(): false | { types: ["back"] } {
  return typesSupported() ? { types: ["back"] } : false;
}
