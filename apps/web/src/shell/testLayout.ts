import { vi } from "vitest";
import { PHONE } from "./isComputer.js";

/**
 * A test's window: a phone (the tab bar and More) or a computer (the sidebar). No other media
 * query matches. Undone by `vi.unstubAllGlobals()`.
 */
export function layout(kind: "phone" | "computer"): void {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: kind === "phone" && (q === PHONE || q === "(max-width: 699px)"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}
