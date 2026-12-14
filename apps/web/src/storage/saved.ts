/**
 * Whether this browser has had saved data, remembered outside the database. Storage can fail for
 * a moment, and the app then opens an empty in-memory database: right in a private window, wrong
 * where data was saved before. Clearing the site's data clears this mark with it, and a private
 * window has its own localStorage.
 */
import type { VuurtorenRepository } from "@app/db";
import { ONBOARDING_DRAFT } from "../screens/onboarding/unfinished.js";
import { readLocal, writeLocal } from "./local.js";

const SAVED = "vuurtoren.saved";

/** Has a saved database been open in this browser before? */
export function savedBefore(): boolean {
  return readLocal(SAVED) !== null;
}

/**
 * The saved database is open: remember it. The first time, also take back what an empty session
 * of an earlier version left behind: its onboarding draft and the address of the welcome, which
 * would run onboarding over the saved data. With the mark set no empty session can follow, so a
 * draft seen later is the learner's own and stays.
 */
export async function markSaved(repo: VuurtorenRepository): Promise<void> {
  if (savedBefore()) return;
  if ((await repo.languageProfile("nl")) && (await hasOwnText(repo))) {
    writeLocal(ONBOARDING_DRAFT, null);
    if (location.pathname.startsWith("/welcome")) history.replaceState(null, "", "/");
  }
  writeLocal(SAVED, "1");
}

/** A text the learner added: onboarding itself only opens a story. */
async function hasOwnText(repo: VuurtorenRepository): Promise<boolean> {
  return (await repo.listTexts()).some((t) => !/^(story|news):/.test(t.sourceRef ?? ""));
}
