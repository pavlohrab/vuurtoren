/** The heading of the page that shows now gets the focus, after a page that has gone. */
export function focusHeading(): void {
  // On a phone a section of Settings hides the page's title.
  const heading = [...document.querySelectorAll<HTMLElement>("main :is(h1, h2)")].find(
    (h) => h.checkVisibility?.() ?? true,
  );
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}
