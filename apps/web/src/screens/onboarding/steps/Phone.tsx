import { PageHead } from "@app/ui";
import { DictionaryPack } from "../../settings/DictionaryPack.js";
import { RecordingsPack } from "../../settings/RecordingsPack.js";
import { StepForm } from "./StepForm.js";

/** A phone that joined. No words are added: only the dictionary and the recordings are offered. */
export function Phone({ leaving, onNext }: { leaving: boolean; onNext: () => void }) {
  return (
    <StepForm label="Next" disabled={leaving} onSubmit={onNext}>
      <PageHead
        title="Get this phone ready"
        line="With the dictionary on this phone, you can look up words while you read."
      />
      <DictionaryPack autoStart onlyProblems />
      {/* Nothing else may be left here: Not now goes on. */}
      <RecordingsPack ask onNotNow={() => void (leaving || onNext())} />
    </StepForm>
  );
}
