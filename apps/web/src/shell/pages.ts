/** The lists of pages the shell treats differently, and the tab each page belongs to. */
import { useLayoutEffect } from "react";
import { useShell } from "./ShellContext.js";

/** A text in the reader, as `pageOf` has it. */
export const READER = "/read/$textId";

/** No tab bar, top bar or sidebar. */
export const NO_MENUS: readonly string[] = ["/lesson", "/review"];

/** No menus while the caller is mounted: a lesson that runs on a page that has them. */
export function useNoMenus(): void {
  const { holdMenusOff } = useShell();
  useLayoutEffect(() => holdMenusOff(), [holdMenusOff]);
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
export const MOVED: readonly string[] = ["/", "/library", READER, "/words/sort"];

/** Pages that say for themselves that sync stopped, so the shell's line stays off them. */
export const OWN_SYNC_LINE: readonly string[] = ["/", "/library"];

/**
 * The new Words, at /words?next=1 until it is the only one: in the new look and with its own line
 * for a stopped sync, as the lists above say of their pages.
 */
export const isNewWords = (path: string, search: object): boolean =>
  path === "/words" && "next" in search;

/** A path as the lists above have it: no trailing slash, and one name for every text. */
export const pageOf = (pathname: string): string =>
  /^\/read\/[^/]+\/?$/.test(pathname) ? READER : pathname.replace(/(.)\/$/, "$1");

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
