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

/**
 * Try again of a page that could not read its data. The button goes with the line, so when the
 * read succeeds the page's title gets the focus, unless the learner has moved it elsewhere.
 */
export function retryToHeading(refetch: () => Promise<{ isSuccess: boolean }>): void {
  const button = document.activeElement;
  void refetch().then(({ isSuccess }) => {
    const now = document.activeElement;
    if (isSuccess && (now === button || now === document.body)) focusHeading();
  });
}
