import { type ReactNode, useEffect, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { SegmentPlan } from "@app/core";
import { ArrowLeft } from "lucide-react";
import { Button, NoticeLine, PageSheet, type ReaderMode, Skeleton } from "@app/ui";
import { errorText } from "../../services/errors.js";
import type { ReadingView } from "../../services/types.js";
import { PageFrame, useOnSheet } from "../../shell/PageFrame.js";
import { TextUpLink } from "../../shell/UpLink.js";

/** A state in place of the text: the page head, one sentence, the way on. */
function StatePage({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action: ReactNode;
}) {
  const sheet = useOnSheet();
  return (
    <div className="page reader-state" data-look="0.5">
      <PageFrame sheet={sheet}>
        <PageSheet title={title} phoneSheet={false}>
          <p className="reader-state-line">{children}</p>
          <div className="reader-state-actions">{action}</div>
        </PageSheet>
      </PageFrame>
    </div>
  );
}

function Back({ className }: { className: string }) {
  return <TextUpLink className={className}>{(place) => `Back to ${place}`}</TextUpLink>;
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

/** The text without word help, while that is prepared or can't be. */
function PlainText({
  data: { text },
  asking,
  retried,
  onRetry,
}: {
  data: ReadingView;
  asking: boolean;
  retried: boolean;
  onRetry: () => void;
}) {
  const sheet = useOnSheet();
  const page = (
    <PageSheet
      phoneSheet={false}
      title={<span lang={text.lang}>{text.title}</span>}
      back={
        sheet ? (
          // As at the end of a text.
          <TextUpLink className="reader-state-back">
            {(place) => (
              <>
                <ArrowLeft size={16} aria-hidden /> {place}
              </>
            )}
          </TextUpLink>
        ) : (
          <Back className="reader-state-back" />
        )
      }
      notice={
        <NoticeLine
          {...(asking && !retried
            ? {}
            : { action: { label: "Try word help again", onAct: onRetry } })}
        >
          {asking ? "Preparing word help…" : "Word help is unavailable for now."}
        </NoticeLine>
      }
    >
      <div lang={text.lang} className="reader-plain-content">
        {text.content}
      </div>
    </PageSheet>
  );
  return (
    <PageFrame sheet={sheet}>
      {sheet ? (
        <article className="page reader-plain" data-look="0.5">
          {page}
        </article>
      ) : (
        <div className="reader-page">
          <article className="reader-plain" data-look="0.5">
            {page}
          </article>
        </div>
      )}
    </PageFrame>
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
      <PlainText
        data={data}
        asking={reading.isFetching}
        retried={retried}
        onRetry={() => {
          if (reading.isFetching) return;
          setRetried(true);
          void reading.refetch();
        }}
      />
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
