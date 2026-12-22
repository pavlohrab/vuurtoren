import { useState } from "react";
import { tabStops } from "./sheetFocus.js";

/** Where Radix places a popover or a menu. */
const PLACED = "data-radix-popper-content-wrapper";

/**
 * What has the focus now, then all it is in, up to the page. A popover sits at the end of the
 * page, so from there the path goes on at the button that opened it. Empty when nothing has it.
 */
function focusPath(): Element[] {
  const path: Element[] = [];
  let el = document.activeElement;
  while (el && el !== document.body && !path.includes(el)) {
    path.push(el);
    const opener =
      el.id && el.parentElement?.hasAttribute(PLACED)
        ? document.querySelector(`[aria-controls="${CSS.escape(el.id)}"]`)
        : null;
    el = opener ?? el.parentElement;
  }
  return path;
}

/** The browser refuses what is gone, hidden, inert or disabled. */
function take(el: Element | undefined): boolean {
  if (!(el instanceof HTMLElement) || !el.isConnected) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/** The first control in `root`, but no text field: a phone's keyboard would come up. */
const firstIn = (root: Element) =>
  tabStops(root).find((el) => !el.matches("input, textarea, [contenteditable='true']"));

/**
 * For a dialog or a sheet with no trigger of its own: the return gives the focus back to what had
 * it as it opened. When that is gone it goes to the nearest part of the page that is left, or to
 * the first control there. It stays where it is once the learner or the screen has moved it out
 * of `closing`.
 */
export function useFocusBack(open: boolean): (closing?: Element | null) => void {
  const [was, setWas] = useState(false);
  const [path, setPath] = useState<Element[]>([]);
  // While it opens and not in an effect: a field in it takes the focus as it mounts.
  if (open !== was) {
    setWas(open);
    if (open) setPath(focusPath());
  }
  return (closing) => {
    const now = document.activeElement;
    if (now && now !== document.body && !closing?.contains(now)) return;
    if (!path.length || take(path[0])) return;
    const page = document.querySelector("main") ?? document.body;
    for (const el of [...path.slice(1), page])
      if (el.isConnected && (take(el) || take(firstIn(el)))) return;
  };
}
