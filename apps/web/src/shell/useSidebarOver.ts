/**
 * The labelled sidebar over the page, where the sidebar is a column of signs (under 1200 px). It is
 * the same element, so there is one landmark. It fades in and out by opacity and can turn back
 * halfway: until the fade out ends it keeps its wide layout, and the page already works.
 */
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useBackClose } from "./backStack.js";

export type SidebarOver = "closed" | "open" | "closing";

const HERE = '.nav-link[aria-current="page"], .nav-link[data-status="active"]';

/** `can`: the sidebar is a column of signs and nothing else lies over the page. */
export function useSidebarOver(can: boolean, sidebar: RefObject<HTMLElement | null>) {
  const [over, setOver] = useState<SidebarOver>("closed");
  if (!can && over !== "closed") setOver("closed");
  const close = useCallback(() => setOver((o) => (o === "open" ? "closing" : o)), []);
  const toggle = useCallback(() => setOver((o) => (o === "open" ? "closing" : "open")), []);
  useBackClose(over === "open", close);

  useEffect(() => {
    const nav = sidebar.current;
    if (over === "closed" || !nav) return;
    if (over === "open") {
      (
        nav.querySelector<HTMLElement>(HERE) ?? nav.querySelector<HTMLElement>(".nav-link")
      )?.focus();
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        close();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }
    // Not when the choice already gave the focus a place, such as a dialog.
    const at = document.activeElement;
    if (!at || at === document.body || nav.contains(at)) {
      // A new page chosen takes it from here to its title (PageHead).
      nav.querySelector<HTMLElement>(".side-collapse")?.focus();
    }
    let here = true;
    const fades = (nav.getAnimations?.({ subtree: true }) ?? []).filter(
      (a) => (a as CSSTransition).transitionProperty === "opacity",
    );
    void Promise.allSettled(fades.map((a) => a.finished)).then(() => {
      if (here) setOver("closed");
    });
    return () => {
      here = false;
    };
  }, [over, sidebar, close]);

  return { over, close, toggle };
}
