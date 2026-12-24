/**
 * An item leaves its list after the learner's own action (E15): it fades and shrinks a little,
 * the items after it close the gap, and only then is the change saved. Filters and searches never
 * call this: they swap the list at once.
 */
import { MOTION, flipFrom, prefersLessMotion } from "@app/ui";
import { inSight } from "./inSight.js";

/** Lets the change reach the page: the query's update and React's render that follows. */
const settle = () =>
  new Promise<void>((done) =>
    setTimeout(() => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => done());
      else done();
    }, 0),
  );

/**
 * Plays `items` out, then awaits `commit`. A change that fails, or one after which an item is
 * still in the page (the data kept it), puts the item back; a failure is thrown again.
 */
export async function leaveThen(
  items: Element[],
  commit: () => Promise<unknown> | void,
  /** False where the page may not move: the items only fade. */
  mayMove = true,
): Promise<void> {
  if (!items.length || typeof items[0]!.animate !== "function") {
    await commit();
    return;
  }
  const less = !mayMove || prefersLessMotion();
  // The rest of each list, where it is now (mid-way through an earlier close-up included).
  const rest = [...new Set(items.flatMap((el) => [...(el.parentElement?.children ?? [])]))].filter(
    (el) => !items.includes(el),
  );
  const before = less ? [] : rest.map((el) => [el, el.getBoundingClientRect()] as const);
  const fades = items.map((el) =>
    el.animate(
      less
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, scale: 1 },
            { opacity: 0, scale: 0.98 },
          ],
      { duration: MOTION.fast, easing: MOTION.easeOut, fill: "forwards" },
    ),
  );
  /** The rest closing up; cancelled when the item comes back, so the move back starts true. */
  let moves: (Animation | null)[] = [];
  // The item takes its place again and the rest move back from where they are now.
  const back = () => {
    const closed = less
      ? []
      : rest.filter((el) => el.isConnected).map((el) => [el, el.getBoundingClientRect()] as const);
    for (const m of moves) m?.cancel();
    for (const el of items) el.removeAttribute("data-gone");
    for (const a of fades) a.cancel();
    for (const [el, box] of closed)
      flipFrom(el, box, { duration: MOTION.base, easing: MOTION.easeInOut });
  };
  await Promise.all(fades.map((a) => a.finished.catch(() => {})));
  for (const el of items) el.setAttribute("data-gone", "");
  // Only what is in sight, before or after. All boxes are read before anything plays.
  moves = before
    .filter(([el, box]) => inSight(box) || inSight(el.getBoundingClientRect()))
    .map(([el, box]) => flipFrom(el, box, { duration: MOTION.base, easing: MOTION.easeInOut }));
  try {
    await commit();
  } catch (e) {
    back();
    throw e;
  }
  await settle();
  if (items.some((el) => el.isConnected)) back();
}
