import { PageHead } from "@app/ui";
import { ImportPackage } from "../../settings/cards/DeckFiles.js";
import { StepForm } from "./StepForm.js";

/** A phone or an iPad brings its Anki cards in as a file. */
export function DeckFile({ leaving, onContinue }: { leaving: boolean; onContinue: () => void }) {
  return (
    <StepForm busy={leaving} onSubmit={onContinue}>
      <PageHead
        title="Your Anki cards"
        line="In Anki, choose File → Export → Anki Deck Package (.apkg), with scheduling information, and choose that file here."
      />
      <ImportPackage />
      <p className="ob-under">
        You can also import it later. Open Settings → Cards and new words and press Import a deck
        file.
      </p>
    </StepForm>
  );
}
