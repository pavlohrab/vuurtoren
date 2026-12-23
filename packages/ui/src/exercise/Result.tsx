import type { RefObject } from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps, ExerciseFeedback } from "../ExerciseCard.js";
import { WordText } from "../WordText.js";
import { fold, type Mode, SpeakButton } from "./shared.js";

interface ResultProps {
  e: Exercise;
  feedback: ExerciseFeedback;
  mode: Mode;
  streak: number;
  missed: boolean;
  submitted: ExerciseCardProps["submitted"];
  betterSentence: boolean;
  writingFeedback: RefObject<HTMLDivElement | null>;
  onSpeak: ExerciseCardProps["onSpeak"];
  say: (text: string, rate?: number) => void;
  resultSpeech: string;
  spoken: { text: string; sentence: boolean };
  resultDutch: string;
  onWord: ExerciseCardProps["onWord"];
  comesBack: boolean;
  topic: ExerciseCardProps["topic"];
  onTryAgain: ExerciseCardProps["onTryAgain"];
  onSaidRight: ExerciseCardProps["onSaidRight"];
  onAnother: ExerciseCardProps["onAnother"];
  onContinue: () => void;
  continueLabel: string;
}

/** What the card says after answering. */
export function Result({
  e,
  feedback,
  mode,
  streak,
  missed,
  submitted,
  betterSentence,
  writingFeedback,
  onSpeak,
  say,
  resultSpeech,
  spoken,
  resultDutch,
  onWord,
  comesBack,
  topic,
  onTryAgain,
  onSaidRight,
  onAnother,
  onContinue,
  continueLabel,
}: ResultProps) {
  /** The word for a right answer, a different one now and then. */
  const praise =
    streak >= 5
      ? `${streak} right in a row`
      : PRAISE[(e.id.length + e.id.charCodeAt(e.id.length - 1)) % PRAISE.length]!;
  // A typed answer a letter or two off is "Almost".
  const typedMiss =
    missed && (mode === "typed" || mode === "dictation") && !!submitted && e.kind !== "use";
  const off = typedMiss ? editDistance(norm(submitted), norm(e.answer)) : 99;
  const almost = typedMiss && off > 0 && off <= 2;
  return (
    <div
      className={cn("ex-strip", feedback.correct ? "ex-strip--right" : "ex-strip--wrong")}
      data-writing-feedback={e.kind === "use" ? "" : undefined}
      role="status"
      aria-live="polite"
      ref={e.kind === "use" ? writingFeedback : undefined}
    >
      <p className="ex-verdict">
        {feedback.correct ? (
          // A tick that pops and draws itself.
          <svg className="ex-tick" viewBox="0 0 40 40" aria-hidden>
            <circle cx="20" cy="20" r="20" />
            <path d="M12 21 l6 6 l11 -13" />
          </svg>
        ) : (
          // A soft × that wobbles in, never a buzzer.
          <svg className="ex-x" viewBox="0 0 28 28" aria-hidden>
            <circle cx="14" cy="14" r="12.5" />
            <path d="M10 10 l8 8 M18 10 l-8 8" />
          </svg>
        )}
        {feedback.correct && !betterSentence
          ? praise
          : almost || (feedback.correct && betterSentence)
            ? "Almost"
            : "Not quite"}
      </p>
      <p className="ex-strip-dutch ex-dutch" lang="nl">
        {onSpeak ? (
          <SpeakButton
            onClick={() => say(resultSpeech)}
            {...(spoken.sentence ? { label: "Play the sentence" } : { word: resultSpeech })}
          />
        ) : null}
        <span>
          {typedMiss && resultDutch === e.answer ? (
            // The answer is the whole line: show it once, letter by letter.
            <LetterDiff answer={e.answer} given={submitted ?? ""} />
          ) : submitted &&
            ((!feedback.correct &&
              (mode === "scramble" || mode === "dictation" || mode === "say")) ||
              betterSentence) ? (
            <MarkedSentence answer={resultDutch} given={submitted} />
          ) : onWord ? (
            <WordText
              text={resultDutch}
              onWord={(form, el) => onWord(form, e.prompt.sentence ?? resultDutch, el)}
            />
          ) : (
            resultDutch
          )}
        </span>
        {onSpeak ? (
          <kbd className="ex-key ex-space-key" aria-hidden>
            Space
          </kbd>
        ) : null}
      </p>
      {typedMiss && resultDutch !== e.answer ? (
        <p className="ex-dutch" lang="nl">
          <LetterDiff answer={e.answer} given={submitted ?? ""} />
        </p>
      ) : !typedMiss &&
        resultDutch !== e.answer &&
        !feedback.correct &&
        e.kind !== "use" &&
        // "het jaar" above has the answer.
        e.kind !== "gender" ? (
        <p>
          Answer:{" "}
          <strong className="ex-dutch" lang="nl">
            {e.answer}
          </strong>
        </p>
      ) : null}
      {missed && comesBack ? (
        <p className="ex-back">↻ It comes back at the end of the lesson</p>
      ) : null}
      {e.prompt.translation ? <p className="ex-translation">{e.prompt.translation}</p> : null}
      {feedback.note ? <p>{feedback.note}</p> : null}
      {e.explanation ? (
        <p className="ex-explanation">
          {e.explanation}
          {topic && !feedback.correct ? (
            <>
              {" "}
              <button type="button" className="ex-topic" onClick={topic.onOpen}>
                More about {topic.title}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {e.metIn ? (
        <p className="ex-metin">
          Where you met it:{" "}
          <span className="ex-dutch" lang="nl">
            {e.metIn.text}
          </span>
        </p>
      ) : null}
      {e.kind === "say" && !feedback.correct && (onTryAgain || onSaidRight) ? (
        <div className="ex-actions">
          {onTryAgain ? (
            <Button variant="secondary" onClick={onTryAgain}>
              Try again
            </Button>
          ) : null}
          {onSaidRight ? (
            <Button variant="ghost" onClick={onSaidRight}>
              I said it right
            </Button>
          ) : null}
        </div>
      ) : null}
      {feedback.correct ? (
        <span className="ex-sparks" aria-hidden>
          {Array.from({ length: 10 }, (_, i) => (
            <i
              key={i}
              style={
                {
                  "--x": `${Math.round(Math.cos((i / 9) * Math.PI + Math.PI) * 110)}px`,
                  "--y": `${-50 - ((i * 37) % 80)}px`,
                  "--d": `${0.12 + ((i * 7) % 5) * 0.04}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </span>
      ) : null}
      {onAnother ? (
        <Button variant="ghost" className="ex-another" onClick={onAnother}>
          Another example
        </Button>
      ) : null}
      <Button variant="primary" className="ex-continue" onClick={onContinue}>
        {missed && continueLabel === "Continue" ? "Got it" : continueLabel}{" "}
        <kbd className="ex-key" aria-hidden>
          Enter
        </kbd>
      </Button>
    </div>
  );
}

/** The right sentence with the words that differ from the learner's underlined, place by place. */
function MarkedSentence({ answer, given }: { answer: string; given: string }) {
  const theirs = given.split(/\s+/).filter(Boolean).map(fold);
  const words = answer.split(/(\s+)/);
  let n = -1;
  return (
    <>
      {words.map((w, i) => {
        if (/^\s+$/.test(w) || !w) return w;
        n++;
        return fold(w) === theirs[n] ? (
          <span key={i}>{w}</span>
        ) : (
          <u key={i} className="ex-diff">
            {w}
          </u>
        );
      })}
    </>
  );
}

/** The right word letter by letter: green where it was right, red where it wasn't. */
function LetterDiff({ answer, given }: { answer: string; given: string }) {
  return (
    <span className="ex-diff ex-letter-diff" aria-label={`Answer: ${answer}`}>
      {[...answer].map((ch, k) => (
        <span
          key={k}
          className={given[k]?.toLowerCase() === ch.toLowerCase() ? "ok" : "no"}
          style={{ animationDelay: `${0.3 + k * 0.05}s` }}
        >
          {/* Each letter is its own box when it moves: a plain space would collapse. */}
          {ch === " " ? " " : ch}
        </span>
      ))}
    </span>
  );
}

/** Lower case, no spaces at the ends: for "how far off" a typed answer is. */
const norm = (x: string | null | undefined) => (x ?? "").trim().toLowerCase();

/** Letters to add, drop, change or swap to get from `a` to `b` (a swap counts once). */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  return d[a.length]![b.length]!;
}

const PRAISE = ["Nice", "Good", "Well done", "Yes", "Right"] as const;
