/** What a sheet does to the rest of the page: `inert`, and where Tab goes (Sheet.tsx). */

/** How many open sheets hold each element, and whether it was inert before the first of them. */
const held = new WeakMap<Element, { by: number; before: boolean }>();

/** Makes the elements inert; the return lifts it, unless another sheet still holds them. */
export function makeInert(els: Element[]): () => void {
  for (const el of els) {
    const h = held.get(el);
    if (h) h.by++;
    else {
      held.set(el, { by: 1, before: el.hasAttribute("inert") });
      el.setAttribute("inert", "");
    }
  }
  return () => {
    for (const el of els) {
      const h = held.get(el);
      if (!h || --h.by > 0) continue;
      held.delete(el);
      if (!h.before) el.removeAttribute("inert");
    }
  };
}

/** Their places are over a scrim. */
const OVER_SCRIM = ".k-toast-viewport, .pwa-update";

/**
 * The page under a sheet that moves between a live page and a covered one. `inert` there makes the
 * browser work out the style of each word of the text again, in the middle of the movement. This
 * keeps the same without it: a screen reader finds nothing in `els`, the focus goes `back` out of
 * them, Tab is `tabFrom`'s and the scrim takes the presses. What lies over the scrim is inert.
 * Only Ctrl+A and the browser's find still reach the covered text.
 */
export function makeAway(els: Element[], back: () => void): () => void {
  const hidden = els.filter((el) => el.getAttribute("aria-hidden") !== "true");
  for (const el of hidden) el.setAttribute("aria-hidden", "true");
  const over = els.flatMap((el) => [
    ...(el.matches(OVER_SCRIM) ? [el] : []),
    ...el.querySelectorAll(OVER_SCRIM),
  ]);
  const live = makeInert(over);
  const onFocus = (e: FocusEvent) => {
    if (els.some((el) => e.target instanceof Node && el.contains(e.target))) back();
  };
  document.addEventListener("focusin", onFocus);
  return () => {
    document.removeEventListener("focusin", onFocus);
    live();
    for (const el of hidden) el.removeAttribute("aria-hidden");
  };
}

const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable="true"]';

/** What Tab stops at inside `root`, in order. */
export function tabStops(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled, [data-radix-focus-guard]") &&
      !el.closest("[inert]") &&
      (typeof el.checkVisibility !== "function" ||
        el.checkVisibility({ checkVisibilityCSS: true })),
  );
}

/** A dialog, menu or popover: it looks after its own Tab. */
const LAYER = "[role='dialog'], [role='alertdialog'], [data-radix-popper-content-wrapper]";

/**
 * Tab at the edge of the sheet. A modal sheet wraps inside itself. With the tabs live it goes on
 * to the tab bar and from there back to the first row. With the page live it goes on to the page.
 * Everywhere else Tab is the browser's.
 */
export function tabFrom(
  e: KeyboardEvent,
  sheet: HTMLElement,
  o: { modal: boolean; tabs: boolean },
) {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
  const active = document.activeElement;
  const layer = active?.closest(LAYER);
  if (layer && layer !== sheet) return;
  const inside = tabStops(sheet);
  const outside = o.modal ? [] : tabStops(document.body).filter((el) => !sheet.contains(el));
  const edge = (list: HTMLElement[]) => (e.shiftKey ? list[0] : list[list.length - 1]);
  const entry = (list: HTMLElement[]) => (e.shiftKey ? list[list.length - 1] : list[0]);
  let to: HTMLElement | undefined;
  if (active && sheet.contains(active)) {
    const leaving = active === edge(inside) || !inside.length || (active === sheet && e.shiftKey);
    if (!leaving) return;
    to = entry(outside) ?? entry(inside) ?? sheet;
  } else if (o.modal) to = entry(inside) ?? sheet;
  else if (o.tabs && active === edge(outside)) to = entry(inside) ?? sheet;
  if (!to) return;
  e.preventDefault();
  to.focus();
}
