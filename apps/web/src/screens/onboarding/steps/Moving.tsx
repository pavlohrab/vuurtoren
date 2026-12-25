import { errorText } from "../../../services/errors.js";
import { PageHead, Spinner } from "@app/ui";
import { plural, savedBefore } from "../../../format.js";
import { mergedText } from "../../../importText.js";
import type { ImportSummary } from "../../../services/nativeTypes.js";
import { StepForm } from "./StepForm.js";
import { useFocusResult } from "./useFocusResult.js";

/** The decks move in. A move that did not finish left everything as it was. */
export function Moving({
  pending,
  progress,
  done,
  moved,
  error,
  onPress,
}: {
  pending: boolean;
  progress: string | null;
  done: ImportSummary | undefined;
  /** They moved in before the app was closed: what came in is not known any more. */
  moved: boolean;
  error: Error | null;
  onPress: () => void;
}) {
  const result = useFocusResult(done ?? error);
  return (
    <StepForm
      label={done || moved ? "Continue" : error ? "Try again" : "Import"}
      busy={pending}
      onSubmit={onPress}
    >
      <PageHead title="Importing your decks" />
      {pending ? (
        <>
          <p role="status">
            <Spinner label="Importing" /> Vuurtoren is saving your cards. This can take a minute.
          </p>
          {progress ? (
            <p className="k-hint" role="status">
              {progress}
            </p>
          ) : null}
        </>
      ) : done ? (
        <p role="status" ref={result} tabIndex={-1}>
          Imported {plural(done.cards, "card")} from {plural(done.notes, "note")}, with{" "}
          {plural(done.reviews, "past review")}. Your reviews now happen in Vuurtoren.{" "}
          {done.merged
            ? mergedText(done.merged, done.backup ?? null)
            : done.backup
              ? savedBefore(done.backup)
              : ""}
        </p>
      ) : error ? (
        <p role="alert" className="error-text" ref={result} tabIndex={-1}>
          The import did not finish. {errorText(error)}
        </p>
      ) : moved ? null : (
        <p>This can take a minute.</p>
      )}
    </StepForm>
  );
}
