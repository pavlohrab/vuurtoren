/**
 * Pieces shared by the exam screens: the clock, the score card, words to learn (Add,
 * Practice) and grammar links, plus recording an attempt.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChevronRight, Clock, Dumbbell, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type ExamPart, type Score, examPartInfo, grammarTopic } from "@app/content";
import { AddToAnki, Button, Chip, cn, useNativeMode, useToast } from "@app/ui";
import { normalizeKey } from "@app/core";
import { useServices } from "../../services/context.js";
import type { ExamAttemptInput } from "../../services/examTypes.js";
import type { AppServices } from "../../services/types.js";
import { errorText } from "../../services/errors.js";
import { formatClock } from "../../exam/timer.js";
import { pct, plural } from "../../format.js";
import { recordKept } from "../../exam/openExam.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { OPENED } from "../../shell/pages.js";

/**
 * The exam clock: remaining time (exam) or elapsed time (practice, and an exam without the timer).
 * `minutes`: elapsed time in whole minutes, "13 minutes so far".
 */
export function ExamClock({
  remaining,
  elapsed,
  minutes = false,
}: {
  remaining: number | null;
  elapsed: number;
  minutes?: boolean;
}) {
  const low = remaining !== null && remaining < 5 * 60_000;
  return (
    <span className="exam-clock" data-low={low || undefined} role="timer" aria-live="off">
      <Clock size={14} aria-hidden />
      {remaining !== null ? (
        <>
          <span className="k-sr">Time left: </span>
          {formatClock(remaining)}
        </>
      ) : minutes ? (
        `${plural(Math.floor(elapsed / 60_000), "minute")} so far`
      ) : (
        <>
          <span className="k-sr">Time spent: </span>
          {formatClock(elapsed)}
        </>
      )}
    </span>
  );
}

/** Says the time to a screen reader when five minutes are left, and when one is. */
export function TimeSaid({ remaining }: { remaining: number }) {
  const mark = remaining <= 60_000 ? 1 : remaining <= 5 * 60_000 ? 5 : 0;
  const [said, setSaid] = useState({ mark: 0, text: "" });
  if (said.mark !== mark)
    setSaid({ mark, text: mark ? `Time left: ${formatClock(remaining)}` : "" });
  return (
    <span className="k-sr" role="status">
      {said.text}
    </span>
  );
}

/** A row that opens in place. */
export function Fold({
  title,
  line,
  open,
  className,
  children,
}: {
  title: ReactNode;
  line?: ReactNode;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={cn("k-disclosure exam-fold", className)} open={open}>
      <summary>
        <span className="k-row-main">
          <span className="k-row-title">{title}</span>{" "}
          {line ? <span className="k-row-hint">{line}</span> : null}
        </span>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
      </summary>
      <div className="k-disclosure-body">{children}</div>
    </details>
  );
}

/** Score vs the estimated pass mark. */
export function ScoreCard({
  part,
  score,
  mode,
  unit = "points",
}: {
  part: ExamPart;
  score: Score;
  mode: "exam" | "practice";
  unit?: string;
}) {
  return (
    <section
      className="exam-score"
      data-part={part}
      aria-label="Your score"
      data-passed={score.passed || undefined}
    >
      <p className="exam-score-big">
        {score.correct}
        <span className="exam-score-of"> / {score.total}</span>
      </p>
      <div className="exam-score-text">
        <h2 className="exam-score-verdict" tabIndex={-1} data-title="">
          {score.passed ? "Likely pass" : "Not there yet"}
          <Chip tone={score.passed ? "success" : "neutral"}>{pct(score.ratio)}</Chip>
        </h2>
        <p className="exam-muted">
          Pass mark about {score.passMark} {unit} of {score.total} (an estimate; the official pass
          marks are not published).
          {mode === "practice" ? " Practice rounds are easier than the timed exam." : ""}
        </p>
      </div>
    </section>
  );
}

/** The top of a self-check on a computer: what to do, before the answers. The score is at the end. */
export function CheckHead({ label }: { label: string }) {
  return (
    <header className="exam-check-head">
      <h2 className="page-title" tabIndex={-1} data-title="">
        Check your answers
      </h2>
      <p className="exam-muted">{label}</p>
      <p>Compare each answer with the model answer and tick the points you have.</p>
    </header>
  );
}

/** The end of a self-check: the save, and on a computer the score over it and the way back after it. */
export function CheckEnd({
  part,
  attempt,
  score,
  mode,
  onSave,
  onExit,
  computer,
}: {
  part: "schrijven" | "spreken";
  attempt: ReturnType<typeof useRecordAttempt>;
  score: Score;
  mode: "exam" | "practice";
  onSave: () => void;
  onExit: () => void;
  computer: boolean;
}) {
  const save = <SaveScore attempt={attempt} score={score} onSave={onSave} />;
  if (!computer) return <div className="exam-nav exam-nav--end">{save}</div>;
  return (
    <div className="exam-sum">
      <ScoreCard part={part} score={score} mode={mode} unit="checklist points" />
      <div className="exam-nav exam-nav--end">
        {save}
        {attempt.isSuccess ? (
          <Button variant="primary" onClick={onExit}>
            <span>
              Back to <span lang="nl">{examPartInfo(part).nl}</span>
            </span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Runs a save of results, then refreshes the attempts list. */
function useSaveResult<T>(save: (services: AppServices, input: T) => Promise<void>) {
  const services = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (input: T) => save(services, input),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["exam", "attempts"] }),
    onError: (e) => toast("Could not save your result", errorText(e)),
  });
}

/** Record a finished session once; refreshes the attempts list. */
export const useRecordAttempt = () =>
  useSaveResult((services, input: ExamAttemptInput) => services.recordExamAttempt(input));

/** Record the mock exam that was just handed in, and any that is still waiting for it. */
export const useRecordKept = () => useSaveResult<void>((services) => recordKept(services));

/**
 * Save a self-checked score (Writing, Speaking): "Result saved" only once the write succeeded,
 * "Saving…" while it runs, and Try again after a failure. While saving and after, the caller
 * locks its checklist, so the saved score is the one on screen.
 */
function SaveScore({
  attempt,
  score,
  onSave,
}: {
  attempt: ReturnType<typeof useRecordAttempt>;
  score: Score;
  onSave: () => void;
}) {
  if (attempt.isSuccess) {
    return (
      <span className="exam-saved" role="status">
        <Check size={16} aria-hidden /> Result saved
      </span>
    );
  }
  if (attempt.isPending) {
    return (
      <Button variant="primary" disabled>
        Saving…
      </Button>
    );
  }
  return (
    <>
      {attempt.isError ? (
        <span className="exam-error" role="alert">
          Not saved yet.
        </span>
      ) : null}
      <Button variant="primary" onClick={onSave}>
        {attempt.isError ? "Try again" : `Save my score (${score.correct}/${score.total})`}
      </Button>
    </>
  );
}

/** Words worth learning from a session: add each to your cards, or practise them all. */
export function WordsToLearn({ words }: { words: { lemma: string; en: string }[] }) {
  const deckChoice = useDeckChoice("reading");
  if (words.length === 0) return null;
  const keys = words.map((w) => normalizeKey(w.lemma)).filter(Boolean);
  return (
    <Fold
      className="exam-words"
      title="Words to learn"
      line={`${plural(words.length, "word")} from the texts where you missed a question`}
    >
      <Link
        to="/practice"
        search={{ words: keys.join(",") }}
        className="k-btn k-btn--secondary k-btn--sm"
      >
        <Dumbbell size={14} aria-hidden /> Practice these
      </Link>
      <ul className="exam-word-list">
        {words.map((w) => (
          <WordRow key={w.lemma} lemma={w.lemma} en={w.en} deckChoice={deckChoice} />
        ))}
      </ul>
    </Fold>
  );
}

function WordRow({
  lemma,
  en,
  deckChoice,
}: {
  lemma: string;
  en: string;
  deckChoice: ReturnType<typeof useDeckChoice>;
}) {
  const services = useServices();
  const toast = useToast();
  const native = useNativeMode();
  const [added, setAdded] = useState<string | null>(null);
  const key = normalizeKey(lemma);
  const add = useMutation({
    mutationFn: async () => {
      const entry = await services.inspectWord(key);
      return services.addToAnki(
        entry.glosses.length ? entry : { ...entry, glosses: [en] },
        deckChoice.chosen ? { deck: deckChoice.chosen } : {},
      );
    },
    onSuccess: (r) => setAdded(r.deck),
    onError: (e) => toast(`Could not add ${lemma}`, errorText(e)),
  });
  return (
    <li className="exam-word">
      <Link to="/words" search={{ word: key }} state={OPENED} className="exam-word-lemma" lang="nl">
        {lemma}
      </Link>
      <span className="exam-word-gloss">{en}</span>
      {added ? (
        <span className="exam-word-done">
          <Check size={14} aria-hidden /> Added
        </span>
      ) : deckChoice.addDeck ? (
        <AddToAnki
          {...deckChoice.addDeck}
          size="sm"
          variant="secondary"
          subject={lemma}
          disabled={add.isPending}
          onAdd={() => add.mutate()}
        />
      ) : (
        <Button size="sm" busy={add.isPending} onClick={() => add.mutate()}>
          <Plus size={14} aria-hidden /> {native ? "My words" : "Anki"}
        </Button>
      )}
    </li>
  );
}

/** Links to the grammar pages a task practises (unknown ids are skipped). */
export function GrammarLinks({ ids }: { ids: readonly string[] }) {
  const topics = [...new Set(ids)].map((id) => grammarTopic(id)).filter((t) => t !== undefined);
  if (topics.length === 0) return null;
  return (
    <p className="exam-grammar">
      <span className="exam-muted">Grammar for this task:</span>{" "}
      {topics.map((t) => (
        <Link
          key={t.id}
          to="/grammar/$topic"
          params={{ topic: t.id }}
          className="exam-grammar-link"
        >
          {t.title}
        </Link>
      ))}
    </p>
  );
}
