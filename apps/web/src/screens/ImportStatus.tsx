import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { Button } from "@app/ui";
import { feedbackOn } from "../feedback/feedback.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { useIsComputer } from "../shell/isComputer.js";
import { describeError, OurError } from "../services/errors.js";
import { type TextImport, textImports } from "../services/textImports.js";

const UNFINISHED = "The server that prepares texts could not process it.";
/** A computer has This app as a page of Settings, a phone under the list. */
function ToFeedback() {
  const computer = useIsComputer(false);
  return (
    <Link to="/settings" search={computer ? { section: "app" } : {}}>
      Settings → This app → Send feedback
    </Link>
  );
}

/** The way to tell us stands only where Settings has Send feedback. */
const saidUnfinished = () => ({
  message: "The server that prepares texts could not finish it.",
  next: feedbackOn() ? (
    <>
      Press Try again. If it fails again, open <ToFeedback /> and add the technical details below.
    </>
  ) : (
    "Press Try again."
  ),
});

interface ImportStatusProps {
  job: TextImport;
  /** Try a failed text again (left out when its input is gone). */
  onRetry?: (() => void) | undefined;
  /** Another text is being prepared: Try again waits. */
  busy?: boolean;
  /** Open the check screen of a text whose words wait to be checked. */
  onCheck?: (() => void) | undefined;
}

/**
 * One text being added, on Add text: while it is prepared, the steps so far (the last one
 * running) with Cancel; once it failed, the error with Try again and Remove.
 */
export function ImportStatus({ job, onRetry, busy = false, onCheck }: ImportStatusProps) {
  if (job.state === "failed") {
    const cause = textImports.cause(job.id);
    const error = cause ?? new OurError(job.error ?? "");
    return (
      <ErrorNotice
        error={error}
        // The server said no more than that it failed.
        {...(describeError(error).message === UNFINISHED ? { said: saidUnfinished() } : {})}
        // Failed in an earlier visit: shown, not announced again.
        role={cause === undefined ? "status" : "alert"}
        title="This text could not be added."
        onRetry={job.canRetry ? onRetry : undefined}
        retryDisabled={busy}
        actions={
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove "${job.title}"`}
            onClick={() => textImports.remove(job.id)}
          >
            Remove
          </Button>
        }
      />
    );
  }
  const last = job.steps.length - 1;
  const file = job.kind === "pdf" || job.kind === "image" || job.kind === "scan";
  // It waits for the person: nothing runs until the words are checked.
  const waits = job.review !== undefined;
  const head = waits ? "Check the text" : "Preparing your text";
  return (
    <section className="import-status" role="status" aria-label={head}>
      <p className="import-status-head">
        {waits ? null : <span className="k-spinner" aria-hidden />}
        <strong>{head}</strong>
      </p>
      <p className="import-status-title">{job.title}</p>
      {job.steps.length && !waits ? (
        <ol className="import-steps">
          {job.steps.map((s, i) => (
            <li key={i} data-done={i < last ? "" : undefined}>
              {i < last ? (
                <Check size={14} aria-hidden />
              ) : (
                <span className="import-step-now" aria-hidden />
              )}
              {s}
            </li>
          ))}
        </ol>
      ) : null}
      {job.steps[last] === "Analyzing the text…" ? (
        <p>Vuurtoren is finding the words you know.</p>
      ) : null}
      {waits ? null : (
        <p className="import-status-hint">
          You can go back to Library. The text appears there when it is ready.
          {file
            ? " If text recognition may have misread some words in a photo or a scanned PDF, Add text asks you to check them."
            : null}
        </p>
      )}
      {/* Saved to Your texts already: too late to cancel, so Remove only takes it off the list. */}
      <div className="row">
        {job.review && onCheck ? (
          <Button size="sm" onClick={onCheck}>
            Check this text
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          aria-label={`${job.saved ? "Remove" : "Cancel"} "${job.title}"`}
          onClick={() => textImports.remove(job.id)}
        >
          {job.saved ? "Remove" : "Cancel"}
        </Button>
      </div>
    </section>
  );
}
