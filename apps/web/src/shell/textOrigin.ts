/**
 * Where a text was opened from: Back from the text leads there, or to Library when that is not
 * known (an address, an added text). The text's words, and a topic or a lesson that its reader
 * opened, are parts of the visit and change nothing. A text opened from a text keeps the place of
 * the first one. Kept with the history entry in this browser session, so a reload keeps it, and a
 * new address in the same tab does not take the place of an earlier visit.
 */
import { defaultParseSearch, type RouterHistory } from "@tanstack/react-router";
import {
  BookOpen,
  BookText,
  ClipboardCheck,
  Dumbbell,
  GraduationCap,
  Languages,
  Lighthouse,
  type LucideIcon,
  MessagesSquare,
  Settings,
  TrendingUp,
} from "lucide-react";
import { useEffect, useState } from "react";
import { levelUp, tabRoot } from "./backStack.js";

const KEY = "vuurtoren.textOrigin";
/** Entries kept: more than anyone goes back through. */
const MOST = 50;

/**
 * The pages with a name for the way back, by the first part of their path, with the icon that the
 * menu has for them. Your route is a part of Progress there.
 */
const PLACES: Record<string, [name: string, icon: LucideIcon]> = {
  "": ["Today", Lighthouse],
  library: ["Library", BookOpen],
  words: ["Words", Languages],
  practice: ["Practice", Dumbbell],
  progress: ["Progress", TrendingUp],
  route: ["Your route", TrendingUp],
  grammar: ["Grammar", BookText],
  exam: ["Exam", ClipboardCheck],
  courses: ["Courses", GraduationCap],
  talk: ["Talk", MessagesSquare],
  settings: ["Settings", Settings],
};

export interface TextOrigin {
  to: string;
  search?: Record<string, unknown>;
  /** The whole address, as the history has it. */
  href: string;
  name: string;
  icon: LucideIcon;
}

const LIBRARY: TextOrigin = {
  to: "/library",
  href: "/library",
  name: "Library",
  icon: BookOpen,
};

interface Kept {
  /** By the key of a history entry, oldest first: the address the entry's text was opened from. */
  entries: [string, string][];
  /** The text visited last, and where that visit started. */
  last?: { textId: string; href?: string };
}

/** Used while the storage is blocked: the place then lasts until a reload. */
let inMemory: Kept = { entries: [] };

function read(): Kept {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Kept) : { entries: [] };
  } catch {
    return inMemory;
  }
}

function write(kept: Kept): void {
  inMemory = kept;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // storage blocked: kept in memory
  }
}

const split = (href: string) => {
  const [path = "/", query = ""] = href.split("#")[0]!.split("?");
  return { path, search: defaultParseSearch(query) as Record<string, unknown> };
};

/** The text a page belongs to: its reader, or its words. */
const textAt = (path: string): string | undefined => {
  const id = /^\/read\/([^/]+)/.exec(path)?.[1];
  return id && decodeURIComponent(id);
};

/** A lesson, an exam part and the steps of adding a course are not opened again: their start is. */
const NOT_AGAIN = /^\/(lesson|practice|review|exam|courses\/import|grammar\/[^/]+\/practice)(\/|$)/;

/** The page to go back to for text `textId` opened at `href`. */
function placeOf(href: string, textId: string): string {
  const { path, search } = split(href);
  const up = levelUp(path, search);
  // A topic that this text's reader opened leads up to the text.
  if (up && (NOT_AGAIN.test(path) || textAt(up.to) === textId)) return up.to;
  if (!NOT_AGAIN.test(path)) return href;
  return path === "/practice" || path === "/exam" ? path : tabRoot(path, search);
}

/** Notes that the app went from the page at `from` (undefined: it opened here) to this entry. */
function note(
  from: string | undefined,
  to: { href: string; state: { __TSR_key?: string } },
  went: "opened" | "back",
): void {
  const textId = textAt(split(to.href).path);
  if (textId === undefined) return;
  const kept = read();
  const key = to.state.__TSR_key;
  const known = kept.entries.find(([k]) => k === key)?.[1];
  let href = known;
  if (went === "opened" && from !== undefined && known === undefined) {
    const place = placeOf(from, textId);
    // From one of its own pages, or from another text: that visit's place.
    href = textAt(split(place).path) === undefined ? place : kept.last?.href;
  }
  const entries = kept.entries.filter(([k]) => k !== key);
  if (key !== undefined && href !== undefined) entries.push([key, href]);
  write({
    entries: entries.slice(-MOST),
    last: { textId, ...(href === undefined ? {} : { href }) },
  });
}

/**
 * Notes where each text is opened from, while the app is drawn. The entry the app opens at is noted
 * before the first draw, so that the reader names the right place at once.
 */
export function useFollowTextOrigin(history: RouterHistory): void {
  useState(() => note(undefined, history.location, "back"));
  useEffect(() => {
    let here = history.location.href;
    return history.subscribe(({ location, action }) => {
      const from = here;
      here = location.href;
      note(from, location, action.type === "PUSH" || action.type === "REPLACE" ? "opened" : "back");
    });
  }, [history]);
}

/** Where the text on the screen was opened from, or null when that is not known. */
export function textOrigin(textId: string): TextOrigin | null {
  const { last } = read();
  if (last?.textId !== textId || last.href === undefined) return null;
  const { path, search } = split(last.href);
  const place = PLACES[path.split("/")[1] ?? ""];
  if (!place) return null;
  const [name, icon] = place;
  return {
    to: path,
    ...(Object.keys(search).length ? { search } : {}),
    href: last.href,
    name,
    icon,
  };
}

/** The way back from a text, as its links have it: Library when nothing else is known. */
export const backFromText = (textId: string | undefined): TextOrigin =>
  (textId === undefined ? null : textOrigin(textId)) ?? LIBRARY;
