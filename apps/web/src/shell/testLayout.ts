import { vi } from "vitest";
import { PHONE } from "./isComputer.js";

/**
 * A test's window: a phone (the tab bar and More), a computer (the sidebar) or a narrow computer
 * (the sidebar as a column of signs). No other media query matches. Undone by
 * `vi.unstubAllGlobals()`.
 */
export function layout(kind: "phone" | "computer" | "narrow"): void {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches:
      kind === "phone"
        ? q === PHONE || q === "(max-width: 699px)"
        : kind === "narrow" && q === "(max-width: 1199px)",
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}
