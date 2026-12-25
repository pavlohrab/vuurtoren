import { PageHead } from "@app/ui";
import { LanguageChoice } from "../deckParts.js";
import type { StepProps } from "../unfinished.js";
import { StepForm } from "./StepForm.js";

export function Language({ draft, set, next }: StepProps) {
  return (
    <StepForm onSubmit={next}>
      <PageHead
        title="Welcome to Vuurtoren"
        line="A few questions first. You can change everything later in Settings."
      />
      <LanguageChoice value={draft.lang} onChange={(lang) => set({ lang })} />
    </StepForm>
  );
}
