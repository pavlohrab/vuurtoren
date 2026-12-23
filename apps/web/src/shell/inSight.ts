/** Whether a box is in the window: only covers in sight are animated. */
export const inSight = (b: DOMRect): boolean =>
  b.bottom >= 0 && b.top <= window.innerHeight && b.right >= 0 && b.left <= window.innerWidth;
