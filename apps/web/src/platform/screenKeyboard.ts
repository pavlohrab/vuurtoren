/**
 * The phone's keyboard, as the page can tell: a text field has the focus and the window got
 * shorter at the same width. The Android app ends its WebView above the keyboard,
 * except on a tablet on its side, where that would leave too little (MainActivity.kt), and Chrome on Android does the same for `interactive-widget=resizes-content`
 * (index.html). A height alone says nothing: split screen makes a window shorter too, but with no
 * field in use.
 *
 * `html[data-screen-keyboard]` is there while the keyboard shows. The reader keeps its page's
 * height meanwhile (screens/reader/heldPage.ts).
 */

/** Less than this (px) is no keyboard: a browser's address bar comes and goes. */
const KEYBOARD_MIN = 100;
/**
 * A field left: its keyboard gets this long (ms) to give the room back. A window still short
 * after that is short for another reason (split screen).
 */
const LEAVE_MS = 800;

export interface ScreenKeyboard {
  /** The field in use; null when there is none and the keyboard has had its time to go. */
  field: Element | null;
  /** The window's size without the keyboard, as far as we know it. */
  full: { width: number; height: number };
  /** The height there is now. */
  height: number;
  /** The keyboard shows. */
  up: boolean;
}

/** A field a keyboard types into. */
export function isTextField(el: unknown): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true;
  return (
    el instanceof HTMLInputElement &&
    !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(el.type)
  );
}

// The layout viewport, which an iPhone's keyboard leaves alone: it pans the page itself.
const size = () => ({
  width: document.documentElement.clientWidth,
  height: document.documentElement.clientHeight,
});

let now: ScreenKeyboard | null = null;
const listeners = new Set<(k: ScreenKeyboard) => void>();

/** The keyboard as it is, or null before `installScreenKeyboard`. */
export const screenKeyboard = (): ScreenKeyboard | null => now;

/** Told at once, before the page is laid out again: a field taken or left, a new size. */
export function onScreenKeyboard(listener: (k: ScreenKeyboard) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Watch the fields and the window; returns the removal. */
export function installScreenKeyboard(root = document.documentElement): () => void {
  let full = size();
  let field: Element | null = null;
  let up = false;
  /** Waiting for the keyboard of a field that was left. */
  let leaving = 0;

  const tell = () => {
    now = { field, full, height: size().height, up };
    if (up) root.dataset["screenKeyboard"] = "";
    else delete root.dataset["screenKeyboard"];
    for (const l of listeners) l(now);
  };
  const done = () => {
    window.clearTimeout(leaving);
    leaving = 0;
    field = null;
    up = false;
    full = size();
    tell();
  };
  const left = () => {
    if (!field || leaving) return;
    if (size().height >= full.height) done();
    else leaving = window.setTimeout(done, LEAVE_MS);
  };
  const onFocusIn = (e: FocusEvent) => {
    if (!isTextField(e.target)) return left();
    // From field to field the keyboard stays, and so does what we know of the full size.
    window.clearTimeout(leaving);
    leaving = 0;
    field = e.target;
    tell();
  };
  const onFocusOut = (e: FocusEvent) => {
    if (!isTextField(e.relatedTarget)) left();
  };
  const onResize = () => {
    const s = size();
    if (!field) {
      full = s;
      return tell();
    }
    if (s.width !== full.width) {
      // Turned, or another window: the keyboard may still be up, and the full height is not known
      // until it goes.
      full = s;
    } else if (s.height >= full.height) {
      full = s;
      up = false;
      if (leaving) return done();
    } else if (full.height - s.height >= KEYBOARD_MIN) up = true;
    else if (s.height > (now?.height ?? 0)) up = false;
    tell();
    // Taken off the page without a word (a pane that closed).
    if (field !== document.activeElement) left();
  };
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  window.addEventListener("resize", onResize);
  tell();
  return () => {
    window.clearTimeout(leaving);
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
    window.removeEventListener("resize", onResize);
    delete root.dataset["screenKeyboard"];
    now = null;
  };
}
