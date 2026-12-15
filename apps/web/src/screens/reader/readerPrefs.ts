/**
 * Reading comforts, remembered per device (localStorage): text size, line spacing, margins,
 * reading font, reading theme, whether cloze blanks show their meaning, when side by side
 * shows the English and where it comes from, how pages turn (book mode, BookPages.tsx), and
 * whether the daily story and news are fetched and shown.
 * Every read and write is guarded: blocked storage just means the defaults.
 */
import { useCallback, useSyncExternalStore } from "react";
import { readingThemeStyle } from "@app/ui";

export const TEXT_SIZES = [16, 17.5, 19.5, 22, 25] as const;
export const LEADINGS = { compact: 1.5, normal: 1.7, relaxed: 1.95 } as const;
export const MARGINS = ["narrow", "normal", "wide"] as const;
export type Margins = (typeof MARGINS)[number];
/** Scrolling, and a single book page on a computer: the line length. Wide margins, short lines. */
export const MEASURES: Record<Margins, string> = {
  narrow: "52rem",
  normal: "44rem",
  wide: "36rem",
};
/** A book page on a phone: the space at each side, in px. */
export const SIDE_MARGINS: Record<Margins, number> = { narrow: 14, normal: 22, wide: 34 };
/** One page of a two-page spread: the widest its text gets, in px. */
export const SPREAD_PAGES: Record<Margins, number> = { narrow: 512, normal: 448, wide: 384 };
export const PAGE_MODES = ["turn", "scroll"] as const;
/** How a page turns in book mode. */
export const TURN_STYLES = ["paper", "follow", "fade", "none"] as const;
const FONTS = {
  literata: '"Literata Variable", Georgia, serif',
  inter: '"Inter Variable", system-ui, sans-serif',
  // Atkinson Hyperlegible Next has no Cyrillic: Cyrillic falls back to Inter glyph by glyph.
  atkinson: '"Atkinson Hyperlegible Next Variable", "Inter Variable", system-ui, sans-serif',
} as const;
export const READING_THEMES = ["app", "paper", "sepia", "night"] as const;
/** Side by side: always, only sentences you know less than 85% of, or on request. */
export const ENGLISH_VISIBILITY = ["always", "hard", "tap"] as const;

export interface ReaderPrefs {
  /** Index into TEXT_SIZES. */
  size: number;
  leading: keyof typeof LEADINGS;
  /** Narrow margins give long lines, wide ones short lines (it was "Line width"). */
  margins: Margins;
  font: keyof typeof FONTS;
  theme: (typeof READING_THEMES)[number];
  /** Cloze: show the blank's meaning above it while it has focus (the first, free hint). */
  clozeMeaning: boolean;
  /** Side by side: when a sentence's English shows. */
  english: (typeof ENGLISH_VISIBILITY)[number];
  /** Side by side: the English comes from the AI provider (when one is set up). */
  englishAI: boolean;
  /** Turn pages like a book, or scroll. */
  pages: (typeof PAGE_MODES)[number];
  /** Two pages side by side when the screen is wide enough. */
  spread: boolean;
  turn: (typeof TURN_STYLES)[number];
  /** Justified text with hyphens. */
  justify: boolean;
  /**
   * Android: the volume keys turn the page in Book and move one screen in Scroll while the reader
   * is open (on unless switched off).
   */
  volumeKeys: boolean;
  /**
   * Scroll: dim every paragraph but the one in the middle of the view, or the one that holds the
   * selected word.
   */
  highlightParagraph: boolean;
  /** The daily story and news on Read; off, nothing is fetched from the data host. */
  daily: boolean;
}

export const DEFAULT_PREFS: ReaderPrefs = {
  size: 2,
  leading: "normal",
  margins: "normal",
  font: "literata",
  theme: "app",
  clozeMeaning: true,
  english: "always",
  englishAI: false,
  pages: "turn",
  spread: true,
  turn: "paper",
  justify: true,
  volumeKeys: true,
  highlightParagraph: false,
  daily: true,
};

const KEY = "vuurtoren-reader-prefs";

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

const narrow = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(max-width: 599px)").matches;

/** Stored preferences merged over the defaults; unknown or broken values are dropped. */
export function readPrefs(): ReaderPrefs {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const size = typeof v["size"] === "number" ? Math.round(v["size"]) : DEFAULT_PREFS.size;
    // Before Margins there was "Line width": a wide line is narrow margins.
    const oldWidth = v["width"] === "wide" ? "narrow" : v["width"] === "narrow" ? "wide" : "normal";
    const bool = (k: keyof ReaderPrefs) =>
      typeof v[k] === "boolean" ? (v[k] as boolean) : (DEFAULT_PREFS[k] as boolean);
    return {
      size: Math.min(TEXT_SIZES.length - 1, Math.max(0, size)),
      leading: pick(v["leading"], Object.keys(LEADINGS) as ReaderPrefs["leading"][], "normal"),
      margins: pick(v["margins"], MARGINS, oldWidth),
      font: pick(v["font"], Object.keys(FONTS) as ReaderPrefs["font"][], "literata"),
      theme: pick(v["theme"], READING_THEMES, "app"),
      clozeMeaning: typeof v["clozeMeaning"] === "boolean" ? v["clozeMeaning"] : true,
      // Side by side shows the English by default ("hard" hid most of it from a learner past A2); a
      // stored "hard" was the old default.
      english:
        v["englishV"] === 2
          ? pick(v["english"], ENGLISH_VISIBILITY, "always")
          : pick(v["english"], ["always", "tap"] as const, "always"),
      englishAI: v["englishAI"] === true,
      pages: pick(v["pages"], PAGE_MODES, "turn"),
      spread: bool("spread"),
      // "flip" (the 3D page turn) became "paper"; anything unknown is the default.
      turn: pick(v["turn"], TURN_STYLES, "paper"),
      // Off by default on a phone: a narrow justified line leaves wide gaps between words.
      justify: typeof v["justify"] === "boolean" ? v["justify"] : !narrow(),
      volumeKeys: bool("volumeKeys"),
      highlightParagraph: bool("highlightParagraph"),
      daily: bool("daily"),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/**
 * The stored preferences as one shared value, so every screen sees a change at once (the
 * Daily switch in Settings and Read). Re-read when storage changes outside the app.
 */
let shared: { key: string; prefs: ReaderPrefs } | null = null;
const listeners = new Set<() => void>();

function storedRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** What the prefs are read from: the stored string, and the width (justify's default). */
const snapshotKey = (): string => `${narrow() ? "narrow" : "wide"}:${storedRaw() ?? ""}`;

function snapshot(): ReaderPrefs {
  const key = snapshotKey();
  if (!shared || shared.key !== key) shared = { key, prefs: readPrefs() };
  return shared.prefs;
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function writePrefs(p: ReaderPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...p, englishV: 2 }));
  } catch {
    /* storage blocked: the change lasts for this visit */
  }
  shared = { key: snapshotKey(), prefs: p };
  for (const l of listeners) l();
}

/** The preferences plus an updater that stores every change; every user sees the change. */
export function useReaderPrefs(): [ReaderPrefs, (patch: Partial<ReaderPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, snapshot, snapshot);
  const update = useCallback((patch: Partial<ReaderPrefs>) => {
    const next = { ...snapshot(), ...patch };
    next.size = Math.min(TEXT_SIZES.length - 1, Math.max(0, next.size));
    writePrefs(next);
  }, []);
  return [prefs, update];
}

/** CSS custom properties for the reader surface (and the reading theme's tokens). */
export function prefsStyle(p: ReaderPrefs): Record<string, string> {
  return {
    ...(p.theme !== "app" ? readingThemeStyle(p.theme) : {}),
    "--reader-size": `${TEXT_SIZES[p.size] ?? 19.5}px`,
    "--reader-leading": String(LEADINGS[p.leading]),
    "--measure": MEASURES[p.margins],
    "--font-reading": FONTS[p.font],
  };
}
