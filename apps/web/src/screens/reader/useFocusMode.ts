import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { onFullScreenLeft, setFullScreen } from "../../platform/fullScreen.js";
import { useBackClose } from "../../shell/backStack.js";
import { type BarRefs, phoneWide } from "./useBars.js";

const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

/** Reading focus mode: whether it is on. Only on a computer: a phone's window ends it. */
export function useFocusMode() {
  const phone = useSyncExternalStore(onResize, phoneWide);
  const [readingFocus, setReadingFocus] = useState(false);
  if (phone && readingFocus) setReadingFocus(false);
  return { readingFocus: readingFocus && !phone, setReadingFocus, canFocus: !phone };
}

/**
 * The full screen of focus mode, and of a text open on the Android phone. Called after useBars, so
 * the floats are measured before focus mode takes the bar away.
 */
export function useFullScreen({
  readingFocus,
  setReadingFocus,
  flow,
  barRef,
}: Pick<ReturnType<typeof useFocusMode>, "readingFocus" | "setReadingFocus"> & {
  barRef: BarRefs["barRef"];
  /** The text shows as a flow (Book or Scroll), not plain while it is analyzed. */
  flow: boolean;
}) {
  /** A book on the Android phone is full screen while open (below); focus mode leaves it so. */
  const phoneBook = useRef(false);
  useEffect(() => {
    if (!readingFocus) return;
    document.documentElement.dataset["readingFocus"] = "";
    // The whole screen: no system bars, no window frame (fullScreen.ts).
    setFullScreen(true);
    const stop = onFullScreenLeft(() => setReadingFocus(false));
    return () => {
      stop();
      // The phone's book stays full screen after focus mode (below).
      if (!phoneBook.current) setFullScreen(false);
      delete document.documentElement.dataset["readingFocus"];
    };
  }, [readingFocus, setReadingFocus]);
  // The bar and the two ways out of focus mode take each other's place, and the keyboard's focus
  // goes with them. A mouse leaves it alone, so Space still scrolls.
  const exitsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!readingFocus) return;
    const exits = exitsRef.current;
    const bar = barRef.current;
    const had = document.activeElement;
    if (had?.matches(":focus-visible") && !had.closest(".reader-page"))
      exits?.querySelector("button")?.focus();
    return () => {
      // Gone from the page by now, and the focus with them.
      if (document.activeElement !== document.body || exits?.dataset["focused"] === undefined)
        return;
      bar?.querySelector<HTMLElement>(".rbar-focus")?.focus();
      // The bars are down: Reading controls.
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>(".book-margin-more")?.focus();
    };
  }, [readingFocus, barRef]);
  // A book on the Android phone fills the screen while it's open: no status or navigation bar
  // (a swipe from the edge shows them for a moment). Not tied to the controls: bars coming and
  // going would move the text. Scroll too, so both modes look the same.
  useEffect(() => {
    if (!flow || !window.VuurtorenScreen || !phoneWide()) return;
    phoneBook.current = true;
    setFullScreen(true);
    return () => {
      phoneBook.current = false;
      setFullScreen(false);
    };
  }, [flow]);
  // Android's back gesture leaves focus mode first.
  useBackClose(readingFocus, () => setReadingFocus(false));
  return exitsRef;
}
