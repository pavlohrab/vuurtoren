/** True while the tour opens a word itself: that tap is not a lookup by the learner (R8-17). */
let tapping = false;

export const isTourTap = (): boolean => tapping;

/** Runs `click` (a synchronous click on a word) as the tour's own tap. */
export function asTourTap(click: () => void): void {
  tapping = true;
  try {
    click();
  } finally {
    tapping = false;
  }
}
