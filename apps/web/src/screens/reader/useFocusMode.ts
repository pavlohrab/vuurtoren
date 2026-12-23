import { useEffect, useRef, useState } from "react";
import { onFullScreenLeft, setFullScreen } from "../../platform/fullScreen.js";
import { useBackClose } from "../../shell/backStack.js";
import { phoneWide } from "./useBars.js";

/** Reading focus mode: whether it is on. */
export function useFocusMode() {
  const [readingFocus, setReadingFocus] = useState(false);
  return { readingFocus, setReadingFocus };
}

/**
 * The full screen of focus mode, and of a text open on the Android phone. Called after useBars, so
 * the floats are measured before focus mode takes the bar away.
 */
export function useFullScreen({
  readingFocus,
  setReadingFocus,
  flow,
}: ReturnType<typeof useFocusMode> & {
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
}
