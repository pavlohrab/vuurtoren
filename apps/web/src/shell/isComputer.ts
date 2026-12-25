/**
 * "This is a computer": the layout with the sidebar. Everything else has the phone's layout with
 * the tabs, also a phone on its side, which is wide but low and has no mouse.
 *
 * The stylesheets say the same in two ways. Inside the shell a rule hangs on its `data-frame`
 * ("phone" or "computer"), which AppShell writes from here. Elsewhere it repeats these queries.
 */
import { useCallback, useRef, useSyncExternalStore } from "react";
import { currentDevice } from "../platform/index.js";
import { onScreenKeyboard, screenKeyboard } from "../platform/screenKeyboard.js";

export const COMPUTER = "(min-width: 700px) and ((min-height: 560px) or (pointer: fine))";
/** Everything that is not a computer. */
export const PHONE = "(max-width: 699px), (max-height: 559px) and (not (pointer: fine))";
/** The reader has a layout of its own for a phone on its side; its frame looks at the width alone. */
const READER_PHONE = "(max-width: 699px)";

export const isComputer = (reader = false): boolean =>
  !matchMedia(reader ? READER_PHONE : PHONE).matches;

/** The main pointer is a mouse, so there is a keyboard too. */
export const hasMouse = (): boolean =>
  window.matchMedia?.("(hover: hover) and (pointer: fine)").matches === true;

/** What a sentence calls this device: "this phone", or "this computer". */
export function thisDevice(computer = isComputer()): "this phone" | "this computer" {
  const { kind } = currentDevice();
  // The app knows what it runs on. A tablet has the layout of a computer.
  if (kind === "android") return "this phone";
  return kind === "desktop" || computer ? "this computer" : "this phone";
}

/**
 * `isComputer` that follows the window. While the screen's keyboard is up it stays what it was: a
 * tablet's window is low then too.
 */
export function useIsComputer(reader: boolean): boolean {
  const last = useRef<{ reader: boolean; is: boolean } | null>(null);
  return useSyncExternalStore(
    useCallback(
      (changed: () => void) => {
        const query = matchMedia(reader ? READER_PHONE : PHONE);
        query.addEventListener("change", changed);
        const stop = onScreenKeyboard(changed);
        return () => {
          query.removeEventListener("change", changed);
          stop();
        };
      },
      [reader],
    ),
    () => {
      if (last.current?.reader !== reader || !screenKeyboard()?.up)
        last.current = { reader, is: isComputer(reader) };
      return last.current.is;
    },
  );
}

/** Under 1200 px a computer's sidebar is a column of signs. */
const NARROW = "(max-width: 1199px)";
export function useNarrow(): boolean {
  return useSyncExternalStore(
    useCallback((changed: () => void) => {
      const query = matchMedia(NARROW);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    }, []),
    () => matchMedia(NARROW).matches,
  );
}

/** A computer with room for a column beside the page. */
function wideDesk(): boolean {
  return (
    currentDevice().kind !== "android" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(min-width: 1100px)").matches
  );
}

/** wideDesk() that follows the window: a computer window made narrow gets the phone's page. */
export function useWideDesk(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const q = window.matchMedia("(min-width: 1100px)");
      q.addEventListener?.("change", changed);
      return () => q.removeEventListener?.("change", changed);
    },
    wideDesk,
    () => false,
  );
}
