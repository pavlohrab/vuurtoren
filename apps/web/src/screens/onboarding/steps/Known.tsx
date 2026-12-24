import { PageHead, Spinner } from "@app/ui";
import { type LevelEstimate, LevelResult } from "../FirstSteps.js";
import { StepForm } from "./StepForm.js";

/** What the reviews from Anki say. */
export function Known({
  estimate,
  counting,
  onNext,
}: {
  estimate: LevelEstimate | null;
  counting: boolean;
  onNext: () => void;
}) {
  return (
    <StepForm onSubmit={onNext}>
      <PageHead
        title={
          estimate
            ? `You know about ${estimate.words.toLocaleString("en")} words`
            : "You start at A1"
        }
        line={
          estimate
            ? `From your Anki reviews. That’s around ${estimate.band}. Vuurtoren will:`
            : null
        }
      />
      {estimate ? (
        <LevelResult estimate={estimate} bars={false} />
      ) : counting ? (
        <Spinner label="Counting" />
      ) : null}
    </StepForm>
  );
}
