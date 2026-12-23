import { type RefObject, useEffect, useState } from "react";
import { bandWaits, takeBand } from "./bands.js";

/**
 * The band of a finished text's cover: it waits until the cover is in sight, unrolls once, and is
 * then just there. Without motion it is there at once.
 */
export function useBand(
  cover: RefObject<HTMLElement | null>,
  textId: string,
  finishedAt: number | undefined,
  moves: boolean,
): "still" | "waits" | "unroll" {
  const [phase, setPhase] = useState<"still" | "waits" | "unroll">("still");
  // Asked again when the text is finished while its cover is on the page.
  const [asked, setAsked] = useState<number>();
  if (finishedAt !== asked) {
    setAsked(finishedAt);
    setPhase(bandWaits(textId, finishedAt) ? "waits" : "still");
  }
  useEffect(() => {
    const el = cover.current;
    if (!el || phase === "still" || finishedAt === undefined) return;
    if (phase === "unroll") {
      const over = (e: AnimationEvent) => {
        if (e.animationName === "k-band-unroll") setPhase("still");
      };
      el.addEventListener("animationend", over);
      return () => el.removeEventListener("animationend", over);
    }
    const seen = () => setPhase(takeBand(textId, finishedAt) && moves ? "unroll" : "still");
    if (typeof IntersectionObserver !== "function") {
      seen();
      return;
    }
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) seen();
      },
      { threshold: 0.5 },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [cover, phase, textId, finishedAt, moves]);
  return moves ? phase : "still";
}
