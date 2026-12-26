import { useLayoutEffect, useSyncExternalStore } from "react";
import { readLocal, writeLocal } from "./storage/local.js";

export type ThemeChoice = "system" | "light" | "dark";

const KEY = "vuurtoren-theme";
const listeners = new Set<() => void>();

function isTheme(v: unknown): v is ThemeChoice {
  return v === "system" || v === "light" || v === "dark";
}

/** Read the persisted theme; falls back to "system" if storage is unavailable. */
function readTheme(): ThemeChoice {
  const v = readLocal(KEY);
  return isTheme(v) ? v : "system";
}

const darkQuery = (): MediaQueryList | undefined =>
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : undefined;

/**
 * The Android app draws the status bar's clock and icons itself, dark or light by the phone's
 * theme, not the app's: with the app dark on a light phone they were black on black. Tell it.
 */
function tellStatusBar(theme: ThemeChoice): void {
  const dark = theme === "dark" || (theme === "system" && !!darkQuery()?.matches);
  try {
    window.VuurtorenInsets?.setDarkBars?.(dark);
  } catch {
    // Not in the Android app, or an older one without it.
  }
}

/**
 * The browser's bar (and an installed web app's) takes its colour from index.html's two
 * theme-color tags, one per phone theme. With the app's own theme both get that theme's colour;
 * "As the phone" gives each its own back. Over a page's sheet it is the sheet's colour.
 */
function tellBrowserBar(theme: ThemeChoice): void {
  const tags = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  const own = (m: HTMLMetaElement) => {
    const page = (m.dataset["own"] ??= m.content);
    return sheets > 0 && covered === null ? (m.dataset["sheet"] ?? page) : page;
  };
  const colour = (dark: boolean) => {
    const tag = tags.find((m) => (m.getAttribute("media") ?? "").includes("dark") === dark);
    return tag && own(tag);
  };
  for (const m of tags) {
    m.content = theme === "system" ? own(m) : (colour(theme === "dark") ?? own(m));
  }
}

let current: ThemeChoice = readTheme();
/** The tone of a page that has its own (`coverBars`). */
let covered: boolean | null = null;
/** How many sheets lie under the bars now: a page's, and a lesson's over it (`useSheetBars`). */
let sheets = 0;

function tellBars(): void {
  const tone = covered === null ? current : covered ? "dark" : "light";
  tellStatusBar(tone);
  tellBrowserBar(tone);
}

/**
 * While a page has a tone of its own, whatever the theme, the phone's status bar and the
 * browser's bar go with it. `null` gives them back to the theme.
 */
export function coverBars(dark: boolean | null): void {
  if (dark === covered) return;
  covered = dark;
  tellBars();
}

/**
 * While `on`, a sheet reaches the top of the phone and the browser's bar has the sheet's color.
 * A lesson lies over a page that can have its own sheet, so each says it for itself.
 */
export function useSheetBars(on: boolean): void {
  // Before the paint, so the bar and the sheet come in one frame.
  useLayoutEffect(() => {
    if (!on) return;
    sheets += 1;
    tellBars();
    return () => {
      sheets -= 1;
      tellBars();
    };
  }, [on]);
}

/** Apply a theme to <html>; "system" removes the override so prefers-color-scheme decides. */
function applyTheme(theme: ThemeChoice): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  tellBars();
}

/** Persist and apply a theme choice. */
function setTheme(theme: ThemeChoice): void {
  current = theme;
  writeLocal(KEY, theme);
  applyTheme(theme);
  listeners.forEach((l) => l());
}

/** Apply the stored theme at startup. */
export function initTheme(): void {
  current = readTheme();
  applyTheme(current);
  // "As the phone": follow the phone when it switches between light and dark.
  darkQuery()?.addEventListener?.("change", tellBars);
}

/** React hook returning the current theme and a setter. */
export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const theme = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
  return [theme, setTheme];
}

/** The theme that shows: the app's own, or the phone's with "As the phone". */
export function useDark(): boolean {
  const [theme] = useTheme();
  const phone = useSyncExternalStore(
    (cb) => {
      const query = darkQuery();
      query?.addEventListener?.("change", cb);
      return () => query?.removeEventListener?.("change", cb);
    },
    () => !!darkQuery()?.matches,
  );
  return theme === "system" ? phone : theme === "dark";
}
