import type { UseQueryResult } from "@tanstack/react-query";
import type { SegmentPlan } from "@app/core";
import { Button, EmptyState, type ReaderMode, Skeleton } from "@app/ui";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import { UpLink } from "../../shell/UpLink.js";

/** What shows when the text cannot be read yet, or at all. */
export function ReaderStates({
  reading,
  plan,
  waiting,
  errorDetails,
}: {
  reading: UseQueryResult<ReadingView | null>;
  plan: SegmentPlan | undefined;
  /** This device can't prepare the text, and the computer has not yet. */
  waiting: boolean;
  /** What the text failed on, as the program said it. */
  errorDetails: string | undefined;
}) {
  const data = reading.data;
  if (reading.isError && !reading.data && waiting) {
    return (
      <div className="page">
        <EmptyState
          title="Waiting for your computer to prepare this text"
          description="It opens here when it's ready."
          action={
            <UpLink to="/library" className="k-btn k-btn--secondary">
              Back to library
            </UpLink>
          }
        />
      </div>
    );
  }
  // A failed background refetch keeps the text on screen; only a failed first load is an error page.
  if (reading.isError && !data) {
    return (
      <div className="page">
        <EmptyState
          title="This text could not be opened"
          description={
            <>
              {errorText(reading.error)}
              {errorDetails ? <small className="reader-error-details">{errorDetails}</small> : null}
            </>
          }
          action={
            <div className="row">
              <Button variant="primary" onClick={() => void reading.refetch()}>
                Try again
              </Button>
              <UpLink to="/library" className="k-btn">
                Back to Library
              </UpLink>
            </div>
          }
        />
      </div>
    );
  }
  if (reading.isPending || (data && !plan && data.plans.length > 0)) {
    return (
      <div className="reader-page">
        <div style={{ maxWidth: "var(--measure)", margin: "0 auto" }} className="stack">
          <Skeleton style={{ height: 24 }} />
          <Skeleton style={{ height: 24 }} />
          <Skeleton style={{ height: 24, width: "70%" }} />
        </div>
      </div>
    );
  }
  if (data?.analysisPending) {
    return (
      <div className="reader-page">
        <article className="reader-plain">
          <UpLink to="/library">Back to library</UpLink>
          <h1>{data.text.title}</h1>
          <p className="k-hint" role="status">
            {reading.isFetching ? "Preparing word help…" : "Word help is unavailable for now."}
          </p>
          <Button
            size="sm"
            variant="secondary"
            disabled={reading.isFetching}
            onClick={() => void reading.refetch()}
          >
            Try word help again
          </Button>
          <div lang={data.text.lang} className="reader-plain-content">
            {data.text.content}
          </div>
        </article>
      </div>
    );
  }
  return (
    <div className="page">
      <EmptyState
        title={data ? "There is nothing to read here yet" : "This text was not found"}
        description={data ? "The text has no readable words." : "It may have been deleted."}
        action={
          <UpLink to="/library" className="k-btn k-btn--primary">
            Back to Library
          </UpLink>
        }
      />
    </div>
  );
}

/** The note over a hard text: the two modes that help. */
export function HardTextNote({
  onMode,
  onClose,
}: {
  onMode: (mode: ReaderMode) => void;
  onClose: () => void;
}) {
  return (
    <div className="reader-hard" role="note">
      {/* The two modes that help with a hard text, by their full names. */}
      <span>
        This text has many new words. Side by side shows the English of each sentence, and Gloss
        shows the English under the words you may not know.
      </span>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          onClose();
          onMode("side");
        }}
      >
        Side by side
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          onClose();
          onMode("gloss");
        }}
      >
        Gloss
      </Button>
      <Button size="sm" variant="ghost" onClick={onClose}>
        Dismiss
      </Button>
    </div>
  );
}

/** Cloze in a text with no blanks. */
export function ClozeEmpty() {
  return (
    <p className="reader-cloze-empty" role="status">
      Cloze hides only words you know well, and this text has none yet.
    </p>
  );
}
