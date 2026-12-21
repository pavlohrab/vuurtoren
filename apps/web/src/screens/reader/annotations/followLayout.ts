/**
 * Runs `place` again when what it places may have moved: a scroll anywhere, a resize, the text
 * changing size or content (`watch`), a font arriving, a transition or animation starting or
 * ending. After each it runs once a frame only while its result changes (a scroll's momentum, a
 * transition) and stops after two frames that give the same: nothing runs while nothing moves.
 * `place` returns a summary of what it placed, compared with ===.
 */
const MOTION = [
  "transitionrun",
  "transitionstart",
  "transitionend",
  "animationstart",
  "animationend",
];

export function followLayout(
  watch: readonly Element[],
  place: () => unknown,
): { now: () => void; stop: () => void } {
  let frame = 0;
  let last = place();
  let still = 0;
  const tick = () => {
    frame = 0;
    const now = place();
    if (now === last) still++;
    else {
      still = 0;
      last = now;
    }
    if (still < 2) frame = window.requestAnimationFrame(tick);
  };
  const kick = () => {
    still = 0;
    if (!frame) frame = window.requestAnimationFrame(tick);
  };
  window.addEventListener("scroll", kick, { capture: true, passive: true });
  window.addEventListener("resize", kick);
  for (const t of MOTION) document.addEventListener(t, kick, true);
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(kick) : null;
  const mo = new MutationObserver(kick);
  for (const el of watch) {
    ro?.observe(el);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
  }
  const fonts = (document as { fonts?: FontFaceSet }).fonts;
  fonts?.addEventListener?.("loadingdone", kick);
  /** What it places changed (a new selection): placed at once, then followed. */
  const now = () => {
    last = place();
    kick();
  };
  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener("scroll", kick, { capture: true });
    window.removeEventListener("resize", kick);
    for (const t of MOTION) document.removeEventListener(t, kick, true);
    ro?.disconnect();
    mo.disconnect();
    fonts?.removeEventListener?.("loadingdone", kick);
  };
  return { now, stop };
}
