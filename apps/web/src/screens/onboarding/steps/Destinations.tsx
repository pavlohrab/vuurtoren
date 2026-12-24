import { PageHead } from "@app/ui";
import { DestinationFields } from "../deckParts.js";
import type { StepProps } from "../unfinished.js";
import { StepForm } from "./StepForm.js";

export function Destinations({
  draft,
  set,
  saving,
  error,
  onSave,
}: StepProps & { saving: boolean; error: unknown; onSave: () => void }) {
  return (
    <StepForm
      label="Save and continue"
      busy={saving}
      disabled={!draft.profile.destinations.default.trim()}
      onSubmit={onSave}
    >
      <PageHead title="Where new words go" />
      <DestinationFields
        compact
        profile={{ ...draft.profile, lang: draft.lang }}
        onChange={(profile) => set({ profile })}
      />
      {error ? (
        <p role="alert" className="error-text">
          Could not save your choices.{" "}
          {error instanceof Error && error.message ? error.message : "Try again."}
        </p>
      ) : null}
    </StepForm>
  );
}
