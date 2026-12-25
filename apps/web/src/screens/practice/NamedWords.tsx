import { Link } from "@tanstack/react-router";
import { type ReactNode, useContext } from "react";
import { Button, ComputerFrameContext, NextUp, PageSheet } from "@app/ui";
import { plural } from "../../format.js";
import type { CountedOverview } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { LitWords } from "./PracticeNext.js";

/** Under the button: where the words are in Anki, what Practice does; and the keys. */
function PracticeNote({ native }: { native: boolean }) {
  return (
    <p className={`k-hint practice-about${native ? " k-keyhint" : ""}`}>
      {native ? null : (
        <>
          Practice trains forms, gender, word order and listening, which Anki doesn’t. Your Anki
          cards stay in Anki.{" "}
        </>
      )}
      <span className="k-keyhint">Keys: 1–4 to choose, Enter to check and go on, Esc to end.</span>
    </p>
  );
}

interface NamedWordsProps {
  focus: string[] | null;
  o: CountedOverview | undefined;
  loading: boolean;
  go: () => void;
  startLabel: string;
  quiet: boolean;
  error: unknown;
  noVoice: boolean;
  options: ReactNode;
  native: boolean;
  /** There is a day to lead to: not with words in Anki. */
  day: boolean;
}

/** "Practice these words": the start of a lesson of named words. */
export function NamedWords({
  focus,
  o,
  loading,
  go,
  startLabel,
  quiet,
  error,
  noVoice,
  options,
  native,
  day,
}: NamedWordsProps) {
  const computer = useContext(ComputerFrameContext);
  const start = (
    <Button
      variant="primary"
      size={computer ? "lg" : "md"}
      busy={loading}
      disabled={!o && !focus}
      onClick={go}
    >
      {loading ? <span className="k-spinner" aria-hidden="true" /> : null}
      {startLabel}
    </Button>
  );
  const failure = error ? (
    <ErrorNotice error={error} title="The lesson could not be prepared." onRetry={go} />
  ) : null;
  return (
    <PageSheet
      title={focus ? "Practice these words" : "Practice"}
      next={
        <>
          <NextUp
            name={focus ? plural(focus.length, "word") : null}
            line={focus ? <LitWords words={focus.slice(0, 8)} more={focus.length > 8} /> : null}
            action={start}
          />
          {failure}
        </>
      }
      line={
        focus && computer ? undefined : focus ? (
          <>
            {plural(focus.length, "word")}: <span lang="nl">{focus.slice(0, 8).join(", ")}</span>
            {focus.length > 8 ? "…" : ""}
          </>
        ) : o?.due !== undefined ? (
          `${plural(o.due, "exercise")} due · ${o.newAvailable} new`
        ) : (
          "Short exercises from words you are learning."
        )
      }
      action={
        focus && day ? (
          <Link to="/" className="k-btn k-btn--secondary">
            Open Today
          </Link>
        ) : null
      }
    >
      <div className={computer ? "pr-body" : "practice-form"}>
        {computer ? null : start}
        {o?.degraded && !quiet ? (
          <p className="k-hint practice-note">
            Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds of
            exercise today.
          </p>
        ) : null}
        {computer ? null : failure}
        {noVoice ? (
          <p className="k-hint practice-note" role="note">
            Add a Dutch voice in your system&rsquo;s settings to practice listening and dictation.
          </p>
        ) : null}

        {options}
        <PracticeNote native={native} />
      </div>
    </PageSheet>
  );
}
