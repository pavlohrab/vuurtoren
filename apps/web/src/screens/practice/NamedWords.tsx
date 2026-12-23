import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { Skill } from "@app/core";
import { Button } from "@app/ui";
import { plural } from "../../format.js";
import type { CountedOverview } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { PageHeader } from "../../shell/PageHeader.js";

/** What Practice is for, in one quiet line (both modes). Without `keys` the keys are shown
 * elsewhere (the side column on a computer). */
function PracticeNote({ native, keys = true }: { native: boolean; keys?: boolean }) {
  return (
    <p className="k-hint practice-about">
      {native
        ? "Practice trains forms, gender, word order and listening, which flashcards don’t."
        : "Practice trains forms, gender, word order and listening, which Anki doesn’t. Your Anki cards stay in Anki."}{" "}
      {keys ? (
        <span className="k-keyhint">
          Keys: 1–4 to choose, Enter to check and go on, Esc to end.
        </span>
      ) : null}
    </p>
  );
}

interface NamedWordsProps {
  focus: string[] | null;
  o: CountedOverview | undefined;
  loading: boolean;
  effective: Skill[];
  go: () => void;
  startLabel: string;
  quiet: boolean;
  error: unknown;
  noVoice: boolean;
  options: ReactNode;
  native: boolean;
}

/** "Practice these words": the start of a lesson of named words. */
export function NamedWords({
  focus,
  o,
  loading,
  effective,
  go,
  startLabel,
  quiet,
  error,
  noVoice,
  options,
  native,
}: NamedWordsProps) {
  return (
    <>
      <PageHeader
        title={focus ? "Practice these words" : "Practice"}
        lede={
          focus ? (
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
        actions={
          <>
            {focus ? (
              <Link to="/practice" className="k-btn k-btn--ghost">
                All due exercises
              </Link>
            ) : null}
            <Button
              variant="primary"
              disabled={loading || effective.length === 0 || (!o && !focus)}
              onClick={go}
            >
              {startLabel}
            </Button>
          </>
        }
      />
      <div className="practice-form">
        {o?.degraded && !quiet ? (
          <p className="k-hint practice-note">
            Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds of
            exercise today.
          </p>
        ) : null}
        {error ? (
          <ErrorNotice error={error} title="The session could not be prepared." onRetry={go} />
        ) : null}
        {noVoice ? (
          <p className="k-hint practice-note" role="note">
            Add a Dutch voice in your system&rsquo;s settings to practice listening and dictation.
          </p>
        ) : null}

        {options}
        <PracticeNote native={native} />
      </div>
    </>
  );
}
