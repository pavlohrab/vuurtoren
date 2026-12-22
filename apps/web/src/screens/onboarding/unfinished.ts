import { readLocal, writeLocal } from "../../storage/local.js";

/** Where the onboarding wizard keeps its step and answers (kept apart so the shell reads it cheaply). */
export const ONBOARDING_DRAFT = "vuurtoren.onboarding";

/**
 * Onboarding was started and not finished. The profile can be saved early (after "Do you use
 * Anki?"), so a profile alone doesn't mean it's done: the app sends the learner back until the
 * last step clears the draft.
 */
export function onboardingUnfinished(): boolean {
  return readLocal(ONBOARDING_DRAFT) !== null;
}

const PROFILE_AWAITED = "vuurtoren.profileAwaited";

/**
 * A phone finished the welcome before the computer's data came in: its profile comes with a later
 * sync, so a missing one does not send the learner back.
 */
export function awaitProfile(): void {
  writeLocal(PROFILE_AWAITED, "1");
}

export function profileAwaited(): boolean {
  return readLocal(PROFILE_AWAITED) !== null;
}
