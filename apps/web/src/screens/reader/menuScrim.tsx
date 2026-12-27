/**
 * With Reading mode or More open, a tap beside it closes it and does nothing else: a clear layer
 * under the menu takes the tap, so no page turns, no word opens and no bars change. The layer
 * leaves the slider free; moving it closes the menu and goes on as a drag (BookScrub.tsx).
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** Closes the menu that is open, or null. Only one is open at a time. */
let closeOpen: (() => void) | null = null;

/** A press on the slider: closes an open menu, and says whether there was one. */
export function closeReaderMenu(): boolean {
  if (!closeOpen) return false;
  closeOpen();
  return true;
}

/** The layer's shape: the whole window, with a hole where the slider is. */
function aroundSlider(): string | undefined {
  const r = document.querySelector(".book-scrub input")?.getBoundingClientRect();
  if (!r?.width) return undefined;
  const at = (x: number, y: number) => `${x}px ${y}px`;
  const hole = [
    at(r.left, r.top),
    at(r.right, r.top),
    at(r.right, r.bottom),
    at(r.left, r.bottom),
    at(r.left, r.top),
  ].join(", ");
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${hole})`;
}

function Scrim({ onClose }: { onClose: () => void }) {
  const [shape, setShape] = useState(aroundSlider);
  useEffect(() => {
    const place = () => setShape(aroundSlider());
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  useEffect(() => {
    closeOpen = onClose;
    return () => {
      closeOpen = null;
    };
  }, [onClose]);
  return createPortal(
    <div
      className="reader-menu-scrim"
      aria-hidden
      style={shape ? { clipPath: shape } : undefined}
      // Kept from the menu's own "pressed outside", which would take this layer away before the
      // click and let the click through. The focus stays where it is.
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    />,
    document.body,
  );
}

/** For a menu of the reader's bar: its layer, and its `onCloseAutoFocus`. */
export function useMenuScrim(open: boolean, close: () => void) {
  const tapped = useRef(false);
  const onClose = () => {
    tapped.current = true;
    close();
  };
  return {
    scrim: open ? <Scrim onClose={onClose} /> : null,
    /** After a tap beside the menu its button does not take the focus: the arrows stay the page's. */
    keepFocus: (e: Event) => {
      if (!tapped.current) return false;
      tapped.current = false;
      e.preventDefault();
      return true;
    },
  };
}
