/**
 * Review's swipe on the shared swipe card (`useSwipeCard`, four ways): left, right, up or down
 * past 90 px, or a quick flick a shorter way, calls the matching action; a short, slow drag
 * springs back. The handlers go on the whole screen, so a swipe can start anywhere, on a button
 * too: the pointer is captured only once it moves, so a tap stays a tap. The card follows the
 * finger and tilts a little, and `direction` names the answer it would give, so the screen can
 * show it before letting go.
 *
 * The answer is given the moment the card is let go (or a button is pressed), and a copy of the
 * card flies off from the app root, so the next card is there at once.
 */
import { type Direction, useSwipeCard } from "@app/ui";
import type { RefObject } from "react";

/** The app root: the copy flies over the whole app, so the screen does not clip it. */
const appRoot = () => document.getElementById("root") ?? document.body;

/**
 * The copy is cloned from the card as it is, and would fly with the answer's colored edge
 * (`data-swipe`) and the rise's marker (`data-enter`) that React wrote on the card.
 */
function plainCopies(host: HTMLElement) {
  for (const copy of host.querySelectorAll(":scope > .k-swipe-copy")) {
    copy.removeAttribute("data-swipe");
    copy.removeAttribute("data-enter");
  }
}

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
}) {
  const swipe = useSwipeCard({
    card: opts.card,
    axes: "xy",
    enabled: opts.enabled,
    riseOpacity: true,
    copyHost: appRoot,
    onDecide(dir, via) {
      const thrown = via !== "key";
      if (thrown) plainCopies(appRoot());
      if (dir === "left") opts.onLeft(thrown);
      else if (dir === "right") opts.onRight(thrown);
      else if (dir === "down") opts.onDown(thrown);
      else opts.onUp(thrown);
    },
    ...(opts.onTap ? { onTap: opts.onTap } : {}),
  });
  return {
    handlers: swipe.handlers,
    /** A button: throws a copy of the card in 200 ms and answers at once. */
    fling: (dir: Direction) => swipe.decide(dir, "button"),
    /** A key: answers at once; nothing flies, and a rise still running ends. */
    key: (dir: Direction) => swipe.decide(dir, "key"),
    /** The next card rises into place (after a swipe or a button, never a key). */
    rise: swipe.rise,
    direction: opts.enabled ? swipe.leaning : null,
  };
}
