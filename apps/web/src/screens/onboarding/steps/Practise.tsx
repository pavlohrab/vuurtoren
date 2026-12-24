import { PageHead, Spinner } from "@app/ui";
import type { PlacementBand } from "../../../services/profileTypes.js";
import { TryPractice } from "../FirstSteps.js";

/** Three questions, opened from the last step, and they end there again. */
export function Practise({
  bands,
  onDone,
}: {
  bands: readonly PlacementBand[] | undefined;
  onDone: () => void;
}) {
  return (
    <>
      <PageHead title="Try a lesson" line="Three questions with your first words." />
      {bands ? <TryPractice bands={bands} onDone={onDone} /> : <Spinner label="Loading words" />}
    </>
  );
}
