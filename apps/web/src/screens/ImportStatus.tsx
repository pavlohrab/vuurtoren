import { Check } from "lucide-react";
import { Button } from "@app/ui";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { OurError } from "../services/errors.js";
import { type TextImport, textImports } from "../services/textImports.js";

interface ImportStatusProps {
  job: TextImport;
  /** Try a failed text again (left out when its input is gone). */
  onRetry?: (() => void) | undefined;
  /** Another text is being prepared: Try again waits. */
  busy?: boolean;
}

/**
 * One text being added, on Add text: while it is prepared, the steps so far (the last one
 * running) with Cancel; once it failed, the error with Try again and Remove.
 */
export function ImportStatus({ job, onRetry, busy = false }: ImportStatusProps) {
  if (job.state === "failed") {
    const cause = textImports.cause(job.id);
    return (
      <ErrorNotice
        error={cause ?? new OurError(job.error ?? "")}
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
  return (
    <section className="import-status" role="status" aria-label="Preparing your text">
      <p className="import-status-head">
        <span className="k-spinner" aria-hidden />
        <strong>Preparing your text</strong>
      </p>
      <p className="import-status-title">{job.title}</p>
      {job.steps.length ? (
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
      <p className="import-status-hint">
        You can leave this page. The text goes to Your texts in Library when it is ready.
        {file
          ? " If text recognition may have misread some words in a photo or a scanned PDF, Add text asks you to check them."
          : null}
      </p>
      {/* Saved to Your texts already: too late to cancel, so Remove only takes it off the list. */}
      <div className="row">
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
