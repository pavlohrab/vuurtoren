/** The lines above the card. Filled by Task 16; until then the ones Today had. */
import { FinishSetup, IosHint } from "../library/TodayStrip.js";
import { NewerSynced } from "../library/NewerSynced.js";

export function TodayNotes() {
  return (
    <>
      <FinishSetup />
      <IosHint />
      <NewerSynced as="note" />
    </>
  );
}
