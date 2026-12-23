import { type RefObject, useEffect, useRef } from "react";
import { takeVolumeKeys } from "../../platform/volumeKeys.js";
import type { BookHandle } from "./BookPages.js";
import type { ScrollHandle } from "./ScrollFlow.js";

/**
 * Elements that use the arrow keys themselves, so ← → do not turn the page there. A plain button
 * (the ribbon, ⋯, Contents, a row in it) does not: after a click on one the arrows still turn.
 */
const WIDGET_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable=true]",
  "[data-tok]",
  "[role=dialog]",
  "[role=alertdialog]",
  "[role=slider]",
  "[role=tab]",
  "[role=radio]",
  "[role=menuitem]",
  "[role=menuitemradio]",
  "[role=menuitemcheckbox]",
  "[role=listbox]",
  "[role=option]",
  "[role=combobox]",
  "[role=spinbutton]",
].join(",");
/** Overlays that own Esc (closing them must not also clear the selection). */
const OVERLAY_SELECTOR =
  "[role=dialog],[role=alertdialog],[role=listbox],[role=option],[role=combobox],[role=menu]";

/** Something open in the reader that Esc closes. */
export interface ReaderLayer {
  id: "simplify" | "selection" | "note" | "translate" | "contents" | "card" | "grammar" | "focus";
  open: boolean;
  close(): void;
}

interface ReaderKeys {
  /** Esc closes the first open one. */
  layers: ReaderLayer[];
  /** A step larger or smaller, or 0 for the usual size. */
  onSize(d: -1 | 0 | 1): void;
  onFocusMode(): void;
  onBookmark(): void;
  onShortcuts(): void;
  onSearch(): void;
  /** Turns the page, or scrolls a screen. */
  onStep(d: 1 | -1): void;
}

/**
 * The reader's keys. Esc closes one layer.
 * j/k/arrows from nowhere move focus into the text; Ctrl/Cmd +/− change the text size; F
 * toggles focus mode. Keys that belong to a control (slider, tabs, select, buttons, dialogs)
 * are left alone.
 */
export function useReaderKeys(p: ReaderKeys): void {
  const latest = useRef(p);
  useEffect(() => {
    latest.current = p;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      const st = latest.current;
      if (e.key === "Escape") {
        if (t?.closest(OVERLAY_SELECTOR)) return;
        st.layers.find((l) => l.open)?.close();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && ["+", "=", "-", "0"].includes(e.key)) {
        e.preventDefault();
        st.onSize(e.key === "0" ? 0 : e.key === "-" ? -1 : 1);
        return;
      }
      const typing = t?.closest("input, textarea, select, [contenteditable=true]");
      if (
        (e.key === "f" || e.key === "F") &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        st.onFocusMode();
        return;
      }
      if (
        (e.key === "b" || e.key === "B") &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        // Held down, the key repeats: one press is one toggle.
        if (!e.repeat) st.onBookmark();
        return;
      }
      if (e.key === "?" && !typing && !t?.closest(OVERLAY_SELECTOR)) {
        e.preventDefault();
        st.onShortcuts();
        return;
      }
      if (
        e.key === "/" &&
        !typing &&
        !t?.closest(OVERLAY_SELECTOR) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        st.onSearch();
        return;
      }
      if (t?.closest(WIDGET_SELECTOR) || e.metaKey || e.ctrlKey || e.altKey) return;
      // ← → from outside the text turn the page; inside it they move word by word.
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        st.onStep(e.key === "ArrowRight" ? 1 : -1);
        return;
      }
      if (e.key === "j" || e.key === "k") {
        const el = document.querySelector<HTMLElement>('[data-tok][tabindex="0"]');
        if (el) {
          e.preventDefault();
          el.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** What a step does in Book and in Scroll, and the volume keys. */
export function useReaderStep({
  stepRef,
  book,
  bookRef,
  scrollRef,
  volumeOn,
}: {
  /** Set here. */
  stepRef: RefObject<(dir: 1 | -1) => void>;
  book: boolean;
  bookRef: RefObject<BookHandle | null>;
  scrollRef: RefObject<ScrollHandle | null>;
  volumeOn: boolean;
}) {
  // ← → and the volume keys turn the book's page, or scroll a screen.
  useEffect(() => {
    stepRef.current = (dir) => {
      if (book) bookRef.current?.turn(dir);
      else scrollRef.current?.step(dir);
    };
  });
  useEffect(() => {
    if (!volumeOn) return;
    return takeVolumeKeys((dir) => stepRef.current(dir));
  }, [volumeOn, stepRef]);
}
