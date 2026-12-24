import { useFocusResult } from "./useFocusResult.js";

/** An answer that could not be saved: what happened, on the step where the button works again. */
export function NotSaved({ error }: { error: unknown }) {
  const result = useFocusResult(error);
  if (!error) return null;
  return (
    <p role="alert" className="error-text" ref={result} tabIndex={-1}>
      Could not save your choices.{" "}
      {error instanceof Error && error.message ? error.message : "Try again."}
    </p>
  );
}
