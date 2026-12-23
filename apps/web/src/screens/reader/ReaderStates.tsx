import { type ReactNode, useEffect, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { SegmentPlan } from "@app/core";
import { Button, NoticeLine, PageHead, type ReaderMode, Skeleton } from "@app/ui";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import { UpLink } from "../../shell/UpLink.js";

/** A state in place of the text (element 13): the page head, one sentence, the way on. */
function StatePage({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="page reader-state" data-look="0.5">
      <PageHead title={title} />
      <p className="reader-state-line">{children}</p>
      <div className="reader-state-actions">{action}</div>
    </div>
  );
}

function Back({ className }: { className: string }) {
  return (
    <UpLink to="/library" className={className}>
      Back to Library
    </UpLink>
  );
}

/** Bars where the text comes; after 5 seconds also the way back. */
function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="reader-page">
      <div className="stack reader-loading" data-look="0.5">
        <Skeleton style={{ height: 24 }} />
        <Skeleton style={{ height: 24 }} />
        <Skeleton style={{ height: 24, width: "70%" }} />
        {slow ? <Back className="k-link" /> : null}
      </div>
    </div>
  );
}

/** What shows when the text cannot be read yet, or at all. */
export function ReaderStates({
  reading,
  plan,
  waiting,
  errorDetails,
}: {
  reading: UseQueryResult<ReadingView | null>;
  plan: SegmentPlan | undefined;
  /** This device can't prepare the text, and the computer has not yet. Unknown: still asking. */
  waiting: boolean | undefined;
  /** What the text failed on, as the program said it. */
  errorDetails: string | undefined;
}) {
  const data = reading.data;
  /** Word help was asked for again: its button keeps its place while it runs. */
  const [retried, setRetried] = useState(false);
  // A failed background refetch keeps the text on screen; only a failed first load is a state.
  const failed = reading.isError && !data;
  if (failed && waiting) {
    return (
      <StatePage
        title="Waiting for your computer to prepare this text"
        action={<Back className="k-btn k-btn--primary" />}
      >
        It opens here when it&apos;s ready.
      </StatePage>
    );
  }
  if (failed && waiting === false) {
    return (
      <StatePage
        title="This text could not be opened"
        action={
          <>
            <Button variant="primary" onClick={() => void reading.refetch()}>
              Try again
            </Button>
            <Back className="k-link" />
          </>
        }
      >
        {errorText(reading.error)}
        {errorDetails ? <small className="reader-error-details">{errorDetails}</small> : null}
      </StatePage>
    );
  }
  if (failed || reading.isPending || (data && !plan && data.plans.length > 0)) {
    return <Loading />;
  }
  if (data?.analysisPending) {
    return (
      <div className="reader-page">
        <article className="reader-plain" data-look="0.5">
          <PageHead
            title={<span lang={data.text.lang}>{data.text.title}</span>}
            back={<Back className="reader-state-back" />}
          />
          <NoticeLine
            {...(reading.isFetching && !retried
              ? {}
              : {
                  action: {
                    label: "Try word help again",
                    onAct: () => {
                      if (reading.isFetching) return;
                      setRetried(true);
                      void reading.refetch();
                    },
                  },
                })}
          >
            {reading.isFetching ? "Preparing word help…" : "Word help is unavailable for now."}
          </NoticeLine>
          <div lang={data.text.lang} className="reader-plain-content">
            {data.text.content}
          </div>
        </article>
      </div>
    );
  }
  return (
    <StatePage
      title={data ? "There is nothing to read here yet" : "This text was not found"}
      action={<Back className="k-btn k-btn--primary" />}
    >
      {data ? "The text has no readable words." : "It may have been deleted."}
    </StatePage>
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
  const choose = (mode: ReaderMode) => () => {
    onClose();
    onMode(mode);
  };
  return (
    <div className="reader-hard" role="note">
      {/* The two modes that help with a hard text, by their full names. */}
      <NoticeLine
        actions={[
          { label: "Side by side", onAct: choose("side") },
          { label: "Gloss", onAct: choose("gloss") },
          { label: "Dismiss", onAct: onClose },
        ]}
      >
        This text has many new words. Side by side shows the English of each sentence, and Gloss
        shows the English under the words you may not know.
      </NoticeLine>
    </div>
  );
}

/** Cloze in a text with no blanks. */
export function ClozeEmpty({ onClose }: { onClose: () => void }) {
  return (
    <div className="reader-cloze-empty">
      <NoticeLine onClose={onClose}>
        Cloze hides only words you know well, and this text has none yet.
      </NoticeLine>
    </div>
  );
}
