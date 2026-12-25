/** Which card stands under Library's head: one at a time, the update first. */

let closedUpdate = false;

/** The update card was answered; kept in memory only, so it ends with the app's start. */
export const closeUpdate = (): void => {
  closedUpdate = true;
};
export const updateClosedNow = (): boolean => closedUpdate;
/** Tests: the next start. */
export const forgetClosedUpdate = (): void => {
  closedUpdate = false;
};

export function noteToShow(p: {
  update: boolean;
  support: boolean;
  updateClosedNow: boolean;
}): "update" | "support" | null {
  if (p.update) return "update";
  return p.support && !p.updateClosedNow ? "support" : null;
}
