/**
 * Review's swipe on the shared swipe card (`useSwipeCard`, four ways): left, right, up or down
 * past 90 px, or a quick flick a shorter way, calls the matching action; a short, slow drag
 * springs back. The handlers go on the whole screen, so a swipe can start anywhere, on a button
 * too: the pointer is captured only once it moves, so a tap stays a tap. The card follows the
 * finger and tilts a little, and `direction` names the answer it would give, so the screen can
 * show it before letting go.
 *
 * The answer is given the moment the card is let go (or a button is pressed), and a copy of the
 * card flies off from the frame, so the next card is there at once.
 */
import { type Direction, useSwipeCard } from "@app/ui";
import { type PointerEvent, type RefObject, useEffect, useEffectEvent, useRef } from "react";

/** As in useSwipeCard: how far under the status bar a press is still the system's (px). */
const TOP_EDGE = 24;

/**
 * The copy flies in the frame, so it keeps the card's size and look. With no frame, over the
 * whole app from its root.
 */
const host = (card: HTMLElement | null) =>
  card?.closest<HTMLElement>(".k-lesson") ?? document.getElementById("root") ?? document.body;

export function useSwipe(opts: {
  enabled: boolean;
  /** The card that follows the finger. */
  card: RefObject<HTMLElement | null>;
  /** Each answer; `thrown` is false for a key, which throws nothing and leaves no rise. */
  onLeft(thrown: boolean): void;
  onRight(thrown: boolean): void;
  onUp(thrown: boolean): void;
  onDown(thrown: boolean): void;
  /**
   * A press that moved a little but was no swipe: on a phone the finger moves while it taps,
   * and once the pointer was captured the card's own click never came (two taps to show the
   * answer). `target` is where the press started.
   */
  onTap?(target: EventTarget | null): void;
  /** The finger that was down is up, or its press is lost; an answer it gave came first. */
  onRelease?(): void;
  /** Holds the pointer that is down on the review. */
  fingerRef?: RefObject<number | null>;
}) {
  const ownRef = useRef<number | null>(null);
  const fingerRef = opts.fingerRef ?? ownRef;
  const release = useEffectEvent((e: Event) => {
    if (fingerRef.current === null) return;
    if ("pointerId" in e) {
      const p = e as globalThis.PointerEvent;
      if (p.pointerId !== fingerRef.current || (p.type === "pointermove" && p.buttons)) return;
    }
    fingerRef.current = null;
    opts.onRelease?.();
  });
  useEffect(() => {
    const kinds = ["pointerup", "pointercancel", "pointermove", "contextmenu", "blur"];
    const on = (e: Event) => release(e);
    for (const k of kinds) window.addEventListener(k, on);
    return () => {
      for (const k of kinds) window.removeEventListener(k, on);
    };
  }, []);
  const swipe = useSwipeCard({
    card: opts.card,
    axes: "xy",
    enabled: opts.enabled,
    riseOpacity: true,
    copyHost: () => host(opts.card.current),
    // The copy is cloned from the card as it is: without these it would fly with the answer's
    // colored edge and the rise's marker that React wrote on the card.
    copyStrip: ["data-swipe", "data-enter"],
    onDecide(dir, via) {
      const thrown = via !== "key";
      if (dir === "left") opts.onLeft(thrown);
      else if (dir === "right") opts.onRight(thrown);
      else if (dir === "down") opts.onDown(thrown);
      else opts.onUp(thrown);
    },
    ...(opts.onTap ? { onTap: opts.onTap } : {}),
  });
  return {
    handlers: {
      ...swipe.handlers,
      onPointerDown(e: PointerEvent<HTMLElement>) {
        // The frame reaches under the status bar. A swipe down from just under the bar opens
        // the notification shade, so it answers nothing (`scroll-margin-top` carries the bar's
        // height here, review.css).
        const zone = e.currentTarget;
        const bar =
          zone instanceof Element ? parseFloat(getComputedStyle(zone).scrollMarginTop) || 0 : 0;
        if (bar && e.clientY < bar + TOP_EDGE) return;
        if (e.isPrimary) fingerRef.current = e.pointerId;
        swipe.handlers.onPointerDown(e);
      },
    },
    /** A button: throws a copy of the card in 200 ms and answers at once. */
    fling: (dir: Direction) => swipe.decide(dir, "button"),
    /** A key: answers at once; nothing flies, and a rise still running ends. */
    key: (dir: Direction) => swipe.decide(dir, "key"),
    /** The next card rises into place (after a swipe or a button, never a key). */
    rise: swipe.rise,
    /** A card that comes back (Undo) is simply there: a rise or a drag of the last card ends. */
    settle: swipe.settle,
    direction: opts.enabled ? swipe.leaning : null,
  };
}
