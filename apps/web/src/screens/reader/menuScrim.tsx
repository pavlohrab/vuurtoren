/**
 * With Reading mode or More open, a tap, swipe, drag or the wheel beside it closes it and does
 * nothing else: a clear layer under the menu takes it, so no page turns, no word opens and no bars
 * change. The layer leaves the reader's bar free but for its title, so its buttons work at once, and
 * the slider; moving that closes the menu and goes on as a drag (BookScrub.tsx).
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** A press that goes this far is a swipe or a drag: the browser gives no click after it. */
const SWIPE_PX = 16;
/** The wheel has stopped after this long, in ms. Until then the layer takes the rest of it. */
const WHEEL_MS = 150;

/** Closes the menu that is open, or null. Only one is open at a time. */
let closeOpen: (() => void) | null = null;

/** A press on the slider: closes an open menu, and says whether there was one. */
export function closeReaderMenu(): boolean {
  if (!closeOpen) return false;
  closeOpen();
  return true;
}

/** The layer's shape: the whole window, with holes for the bar's buttons and the slider. */
function aroundControls(): string | undefined {
  const box = (el: Element) => el.getBoundingClientRect();
  const bar = document.querySelector(".rbar");
  const holes: { left: number; top: number; right: number; bottom: number }[] = [];
  if (bar) {
    const { left, top, right, bottom } = box(bar);
    holes.push({ left, top, right, bottom });
    // The bookmark hangs under the bar. Only that part: a hole inside a hole would close it.
    for (const el of bar.querySelectorAll("button, a")) {
      const r = box(el);
      if (r.width && r.bottom > bottom)
        holes.push({ left: r.left, top: bottom, right: r.right, bottom: r.bottom });
    }
    // The title, inside the bar's hole, is closed again. A touch browser gives a tap on something
    // that takes none to the nearest link, and that is ‹.
    const back = bar.querySelector(".rbar-back");
    const head = bar.querySelector(".rbar-head");
    if (back && head) holes.push({ left: box(back).right, top, right: box(head).right, bottom });
  }
  const slider = document.querySelector(".book-scrub input");
  if (slider && box(slider).width) holes.push(box(slider));
  if (!holes.length) return undefined;
  const at = (x: number, y: number) => `${x}px ${y}px`;
  const cuts = holes.flatMap((r) => [
    at(r.left, r.top),
    at(r.right, r.top),
    at(r.right, r.bottom),
    at(r.left, r.bottom),
    at(r.left, r.top),
    "0 0",
  ]);
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${cuts.join(", ")})`;
}

function Scrim({ onClose }: { onClose: () => void }) {
  const [shape, setShape] = useState(aroundControls);
  useEffect(() => {
    const place = () => setShape(aroundControls());
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  const from = useRef<{ x: number; y: number } | null>(null);
  const wheel = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(wheel.current), []);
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
        from.current = { x: e.clientX, y: e.clientY };
        // A mouse drag that ends over the menu comes back here too.
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      // A swipe gives no click. Closed when it ends, so that none of it reaches the page.
      onPointerUp={(e) => {
        const f = from.current;
        if (f && Math.max(Math.abs(e.clientX - f.x), Math.abs(e.clientY - f.y)) > SWIPE_PX)
          onClose();
      }}
      onPointerCancel={onClose}
      onWheel={() => {
        window.clearTimeout(wheel.current);
        wheel.current = window.setTimeout(onClose, WHEEL_MS);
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
