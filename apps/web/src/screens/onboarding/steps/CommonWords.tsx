import { Button, PageHead, Spinner } from "@app/ui";
import type { StepProps } from "../unfinished.js";
import { useFocusResult } from "./useFocusResult.js";

/** The most common words of the level: Yes adds every level, Not now none (decision 17). */
export function CommonWords({
  draft,
  next,
  adding,
  progress,
  error,
  onAdd,
}: StepProps & {
  adding: boolean;
  progress: { done: number; total: number } | null;
  error: unknown;
  onAdd: () => void;
}) {
  const result = useFocusResult(error);
  return (
    <>
      <PageHead
        title={`Start with the most common ${draft.level ?? "A1"} words?`}
        line="You get 10 new ones on the first day."
      />
      <div className="ob-acts">
        <Button size="lg" disabled={adding} onClick={onAdd}>
          Yes
        </Button>
        <Button size="lg" disabled={adding} onClick={next}>
          Not now
        </Button>
      </div>
      {adding ? (
        <p role="status">
          <Spinner label="Adding words" />{" "}
          {progress
            ? `Adding words… ${progress.done.toLocaleString("en")} of ${progress.total.toLocaleString("en")}`
            : "Adding the words…"}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error-text" ref={result} tabIndex={-1}>
          Could not add the words.{" "}
          {error instanceof Error && error.message ? error.message : "Try again."}
        </p>
      ) : null}
    </>
  );
}
