/** What the swipe card and the sheet share: which press starts a drag, and when it has ended. */

/** A pointer that also moves with nothing pressed. */
export const hovers = (type: string) => type === "mouse" || type === "pen";

/** A press with another button than the first (a right click, a pen's side button) starts no drag. */
export const otherButton = (e: { pointerType: string; button: number }) =>
  hovers(e.pointerType) && e.button !== 0;

/** It moves with the first button up: it was let go where nobody heard it. */
export const letGoUnheard = (type: string, buttons: number) => hovers(type) && !(buttons & 1);

/**
 * Tells `lost` when the held press ends out of the element's hearing: let go outside it before
 * it was a drag, the window losing the focus, or a menu, which takes the release of a mouse or a
 * pen. The element's own handlers come first, so a release they heard leaves no press here.
 */
export function onPressLost(
  held: () => { id: number; type: string } | null,
  lost: (why: "end" | "menu" | "blur") => void,
): () => void {
  const end = (e: PointerEvent) => {
    if (held()?.id === e.pointerId) lost("end");
  };
  const menu = () => {
    const p = held();
    if (p && hovers(p.type)) lost("menu");
  };
  const blur = () => {
    if (held()) lost("blur");
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("contextmenu", menu, true);
  window.addEventListener("blur", blur);
  return () => {
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("contextmenu", menu, true);
    window.removeEventListener("blur", blur);
  };
}
