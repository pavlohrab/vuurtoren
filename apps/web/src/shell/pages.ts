/** The lists of pages the shell treats differently, and the tab each page belongs to. */
import { useLayoutEffect } from "react";
import { useShell } from "./ShellContext.js";

/** A text in the reader, as `pageOf` has it. */
export const READER = "/read/$textId";

/** Words from this text, as `pageOf` has it. */
const TEXT_WORDS = "/read/$textId/words";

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
const MOVED: readonly string[] = [
  "/",
  "/library",
  READER,
  TEXT_WORDS,
  "/words",
  "/words/sort",
  "/practice",
  // With nothing due; while it has cards it has no menus and no bar.
  "/review",
  "/progress",
  "/route",
  "/settings",
  "/grammar",
  "/import",
  "/talk",
];

/**
 * A page of MOVED, a grammar topic and its practice (its lesson has no menus, and the page before
 * and after it has its own head), Exam and a part of it, or a page of Courses. An exam session,
 * which has `mode` in its address, keeps its bar.
 */
export const hasNewLook = (path: string, mode?: unknown): boolean =>
  MOVED.includes(path) ||
  /^\/grammar\/[^/]+(\/practice)?$/.test(path) ||
  (!mode && /^\/exam(\/[^/]+)?$/.test(path)) ||
  // Courses, Add a course, a course, its outline and a unit.
  /^\/courses(\/[^/]+(\/(\d+|edit))?)?$/.test(path);

/** Pages that say for themselves that sync stopped, so the shell's line stays off them. */
export const OWN_SYNC_LINE: readonly string[] = ["/", "/library", "/words"];

/** The old address of the list of words, which leads on to Words. */
export const OLD_WORDS = "/words/all";

/** A path as the lists above have it: no trailing slash, and one name for every text. */
export function pageOf(pathname: string): string {
  if (/^\/read\/[^/]+\/?$/.test(pathname)) return READER;
  if (/^\/read\/[^/]+\/words\/?$/.test(pathname)) return TEXT_WORDS;
  const path = pathname.replace(/(.)\/$/, "$1");
  return path === OLD_WORDS ? "/words" : path;
}

/** The state of a link that opens Words from another page: Back on a phone leads there again. */
export const OPENED = { opened: true } as const;
declare module "@tanstack/react-router" {
  interface HistoryState {
    opened?: boolean;
    /** The entry is of a word's card on Words: the list that lies under it. */
    cardOver?: string | undefined;
  }
}

export type Tab = "today" | "library" | "words" | "practice" | "more";

/** The place of the tab bar a page belongs to, or null for one that has none. */
export function tabOf(pathname: string, from?: unknown): Tab | null {
  if (pathname === "/") return "today";
  if (/^\/(library|import|read)(\/|$)/.test(pathname)) return "library";
  if (/^\/(words|review)(\/|$)/.test(pathname)) return "words";
  if (/^\/(practice|lesson)(\/|$)/.test(pathname)) return "practice";
  // Progress opens from Today and Words; the More sheet keeps its own place. An old address may
  // still say from=practice, which is Today too.
  if (pathname === "/route") return "today";
  if (pathname === "/progress") return from === "more" ? "more" : "today";
  return /^\/(grammar|exam|courses|talk|settings)(\/|$)/.test(pathname) ? "more" : null;
}
