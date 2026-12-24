/** The lists of pages the shell treats differently, and the tab each page belongs to. */
import { useLayoutEffect } from "react";
import { useShell } from "./ShellContext.js";

/** No tab bar, top bar or sidebar. */
export const NO_MENUS: readonly string[] = ["/lesson", "/review"];

/** No menus while the caller is mounted: a lesson that runs on a page that has them. */
export function useNoMenus(): void {
  const { holdMenusOff } = useShell();
  useLayoutEffect(() => holdMenusOff(), [holdMenusOff]);
}

/** No top bar while the caller is mounted: a page at an address that no list has. */
export function useNoTopBar(): void {
  const { holdTopBarOff } = useShell();
  useLayoutEffect(() => holdTopBarOff(), [holdTopBarOff]);
}

/** Menus on a page of NO_MENUS while `on`: Review with nothing due is a page, not a lesson. */
export function useMenus(on: boolean): void {
  const { showMenus } = useShell();
  useLayoutEffect(() => (on ? showMenus() : undefined), [on, showMenus]);
}

/**
 * Pages in the new look: no top bar. A phone finds what it held in More, a computer at the
 * sidebar's foot.
 */
const MOVED: readonly string[] = ["/", "/settings", "/grammar", "/import", "/talk"];

/**
 * A page of MOVED, a grammar topic, or Exam and a part of it. A topic's practice is a lesson and
 * keeps its bar, and so does an exam session, which has `mode` in its address.
 */
export const hasNewLook = (path: string, mode?: unknown): boolean =>
  MOVED.includes(path) ||
  /^\/grammar\/[^/]+$/.test(path) ||
  (!mode && /^\/exam(\/[^/]+)?$/.test(path));

/** Pages that say for themselves that sync stopped, so the shell's line stays off them. */
export const OWN_SYNC_LINE: readonly string[] = ["/"];

/** A path as the lists above have it, without a trailing slash. */
export const pageOf = (pathname: string): string => pathname.replace(/(.)\/$/, "$1");

export type Tab = "today" | "library" | "words" | "practice" | "more";

/** The place of the tab bar a page belongs to, or null for one that has none. */
export function tabOf(pathname: string, from?: unknown): Tab | null {
  if (pathname === "/") return "today";
  if (/^\/(library|import|read)(\/|$)/.test(pathname)) return "library";
  if (/^\/(words|review)(\/|$)/.test(pathname)) return "words";
  if (/^\/(practice|lesson)(\/|$)/.test(pathname)) return "practice";
  // Progress opens from Today, and from Practice and More too.
  if (pathname === "/progress")
    return from === "practice" ? "practice" : from === "more" ? "more" : "today";
  return /^\/(grammar|exam|courses|talk|settings)(\/|$)/.test(pathname) ? "more" : null;
}
