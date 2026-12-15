/**
 * Android: the volume keys move the reader on or back, when the reader asks for them. The app
 * (MainActivity.kt) offers `window.VuurtorenKeys`; while the page has said yes, a press of
 * volume down or up comes to `window.__vuurtorenVolumeKey(1 | -1, repeat)` instead of changing the
 * volume. Everywhere else there are no such keys.
 */
import { onSounding } from "../audio/play.js";

declare global {
  interface Window {
    VuurtorenKeys?: { setVolumeKeys(on: boolean): void };
    __vuurtorenVolumeKey?: (dir: number, repeat?: number) => void;
  }
}

/** True in the Android app, where the volume keys can turn pages. */
export function hasVolumeKeys(): boolean {
  return typeof window !== "undefined" && !!window.VuurtorenKeys;
}

/**
 * Take the volume keys: down is the next page, up the previous one. Returns the function that
 * gives them back to the phone.
 */
export function takeVolumeKeys(onKey: (dir: 1 | -1) => void): () => void {
  const bridge = typeof window === "undefined" ? undefined : window.VuurtorenKeys;
  if (!bridge) return () => {};
  // A held key sends repeats (repeat > 0); only the first press counts. An older app sends no count.
  const handler = (dir: number, repeat?: number) => {
    if (repeat !== undefined && repeat > 0) return;
    onKey(dir < 0 ? -1 : 1);
  };
  window.__vuurtorenVolumeKey = handler;
  try {
    bridge.setVolumeKeys(true);
  } catch {
    return () => {};
  }
  // While a word or a sentence is said, the keys change the volume again.
  const off = onSounding((on) => {
    try {
      bridge.setVolumeKeys(!on);
    } catch {
      /* the app is going away */
    }
  });
  return () => {
    off();
    if (window.__vuurtorenVolumeKey === handler) delete window.__vuurtorenVolumeKey;
    try {
      bridge.setVolumeKeys(false);
    } catch {
      /* the app is going away */
    }
  };
}
