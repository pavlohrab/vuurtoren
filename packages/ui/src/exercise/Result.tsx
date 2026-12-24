import { RotateCcw } from "lucide-react";
import { type ReactNode, type RefObject, useContext, useState } from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps, ExerciseFeedback } from "../ExerciseCard.js";
import { ResultSheet } from "../ResultSheet.js";
import { SayResult } from "../sayResult.js";
import { WordText } from "../WordText.js";
import { isChoice, resultOf, typedMiss, wordOf } from "./resultOf.js";
import { fold, type Mode, SpeakButton } from "./shared.js";

interface ResultProps {
  e: Exercise;
  feedback: ExerciseFeedback;
  mode: Mode;
  streak: number;
  submitted: ExerciseCardProps["submitted"];
  writingFeedback: RefObject<HTMLDivElement | null>;
  onSpeak: ExerciseCardProps["onSpeak"];
  say: (text: string, rate?: number) => void;
  spoken: { text: string; sentence: boolean };
  resultDutch: string;
  onWord: ExerciseCardProps["onWord"];
  comesBack: boolean;
  topic: ExerciseCardProps["topic"];
  topicBack: ExerciseCardProps["topicBack"];
  toWrite: ExerciseCardProps["toWrite"];
  saveError: ExerciseCardProps["saveError"];
  onTryAgain: ExerciseCardProps["onTryAgain"];
  onSaidRight: ExerciseCardProps["onSaidRight"];
  onAnother: ExerciseCardProps["onAnother"];
  onContinue: () => void;
  continueLabel: string;
  motion: boolean;
  keys: boolean;
}

/** The names of the rungs a word can move up to (STAGE_NAMES of @app/core). */
const RUNGS = { 2: "Build", 3: "Write" } as const;

/**
 * The panel after an answer: at the bottom of a lesson's frame, or at the foot of the card where
 * there is no frame (a course, the first steps).
 */
export function Result({
  e,
  feedback,
  mode,
  streak,
  submitted,
  writingFeedback,
  onSpeak,
  say,
  spoken,
  resultDutch,
  onWord,
  comesBack,
  topic,
  topicBack,
  toWrite,
  saveError,
  onTryAgain,
  onSaidRight,
  onAnother,
  onContinue,
  continueLabel,
  motion,
  keys,
}: ResultProps) {
  const [arrivedAt] = useState(() => performance.now());
  // The frame's own live region says the result. Without a frame the panel is read itself.
  const inFrame = useContext(SayResult) !== null;
  const right = feedback.correct;
  const given = submitted ?? "";
  const { title, line, back, moved } = resultOf(e, given, {
    ...feedback,
    streak,
    comesBack,
    topicBack,
    toWrite,
  });
  const typed = typedMiss(e, given, feedback);
  const better = e.kind === "use" && !!feedback.better;
  /** The Dutch with its speaker, after a miss. The correcting line has the word already. */
  const showDutch = better || (!right && (!line || !!e.prompt.sentence));
  const inTitle = !right && isChoice(e);
  const words = (text: string, sentence: string): ReactNode =>
    onWord ? <WordText text={text} onWord={(form, el) => onWord(form, sentence, el)} /> : text;
  return (
    <ResultSheet
      className={cn("ex-strip", right ? "ex-strip--right" : "ex-strip--wrong")}
      data-look="0.5"
      data-testid="result"
      data-writing-feedback={e.kind === "use" ? "" : undefined}
      {...(inFrame ? {} : { role: "status", "aria-live": "polite" as const })}
      ref={e.kind === "use" ? writingFeedback : undefined}
      tone={right ? "right" : "wrong"}
      title={title}
      say={asSentences([title, !inTitle && showDutch && resultDutch, feedback.note])}
      heading={
        <>
          {right ? (
            // A tick that pops and draws itself.
            <svg className="ex-tick" viewBox="0 0 40 40" aria-hidden>
              <circle cx="20" cy="20" r="20" />
              <path d="M12 21 l6 6 l11 -13" />
            </svg>
          ) : null}
          <span>
            {inTitle && e.kind !== "meaning-choice" ? (
              <WithDutch text={title} dutch={e.answer.replace(/\.$/, "")} />
            ) : (
              title
            )}
          </span>
        </>
      }
      arrivedAt={arrivedAt}
      motion={motion}
      actions={
        <>
          {e.kind === "say" && !right && (onTryAgain || onSaidRight) ? (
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
          <Button
            variant="primary"
            size="lg"
            className="k-btn--block ex-continue"
            onClick={onContinue}
          >
            {continueLabel}{" "}
            {keys ? (
              <kbd className="ex-key" aria-hidden>
                Enter
              </kbd>
            ) : null}
          </Button>
        </>
      }
    >
      {saveError ? (
        <p className="ex-line error-text" role="alert">
          {saveError}
        </p>
      ) : null}
      {line ? (
        <p className="ex-line">
          <CorrectingLine
            text={line}
            right={e.pairOf?.[e.answer]?.nl}
            wrong={e.pairOf?.[given]?.nl}
            words={(nl) => words(nl, nl)}
          />
        </p>
      ) : null}
      {showDutch ? (
        <p className="ex-strip-dutch ex-dutch" lang="nl">
          {onSpeak ? (
            <SpeakButton
              onClick={() => say(spoken.text)}
              {...(spoken.sentence ? { label: "Play the sentence" } : { word: spoken.text })}
            />
          ) : null}
          <span>
            {typed && resultDutch === e.answer ? (
              // The answer is the whole line: show it once, letter by letter.
              <LetterDiff answer={e.answer} given={given} />
            ) : given &&
              (mode === "scramble" || mode === "dictation" || mode === "say" || better) ? (
              <MarkedSentence answer={resultDutch} given={given} />
            ) : (
              words(resultDutch, e.prompt.sentence ?? resultDutch)
            )}
          </span>
          {onSpeak && keys ? (
            <kbd className="ex-key ex-space-key" aria-hidden>
              Space
            </kbd>
          ) : null}
        </p>
      ) : null}
      {typed && resultDutch !== e.answer ? (
        <p className="ex-dutch" lang="nl">
          <LetterDiff answer={e.answer} given={given} />
        </p>
      ) : !right && !inTitle && !typed && resultDutch !== e.answer && e.kind !== "use" ? (
        <p>
          Answer:{" "}
          <strong className="ex-dutch" lang="nl">
            {e.answer}
          </strong>
        </p>
      ) : null}
      {back ? (
        <p className="ex-comes">
          <RotateCcw size={13} aria-hidden />
          {back}
        </p>
      ) : null}
      {right && feedback.movedUp ? (
        <p className="ex-moved">
          <span className="ex-rung" aria-hidden>
            {[1, 2, 3].map((n) => (
              <i key={n} data-on={n <= feedback.movedUp!.rung ? "" : undefined} />
            ))}
          </span>
          <span>
            {moved ? <WithDutch text={moved} dutch={wordOf(e)} /> : RUNGS[feedback.movedUp.rung]}
          </span>
        </p>
      ) : null}
      {e.prompt.translation ? <p className="ex-translation">{e.prompt.translation}</p> : null}
      {feedback.note ? <p className="ex-note">{feedback.note}</p> : null}
      {e.explanation ? (
        <p className="ex-explanation">
          <QuotedDutch text={e.explanation} />
        </p>
      ) : null}
      {topic && !right ? (
        <p>
          <button type="button" className="k-link k-link--sm" onClick={topic.onOpen}>
            More about {topic.title}
          </button>
        </p>
      ) : null}
      {e.metIn && !e.fromTopic ? (
        <p className="ex-metin">
          Where you met it: <i lang="nl">{words(e.metIn.text, e.metIn.text)}</i>
          {e.metIn.title ? (
            <>
              {" "}
              <span className="ex-metin-title" lang="nl">
                {e.metIn.title}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
      {onAnother ? (
        <p>
          <button type="button" className="k-link k-link--sm" onClick={onAnother}>
            Another example
          </button>
        </p>
      ) : null}
    </ResultSheet>
  );
}

/** What a screen reader hears: each part ends like a sentence before the next one. */
const asSentences = (parts: (string | false | undefined)[]): string =>
  parts
    .filter((p) => !!p)
    .map((p, i, all) => (i < all.length - 1 && !/[.!?…]$/.test(p as string) ? `${p}.` : p))
    .join(" ");

/** An English line with its Dutch word in the reading letters, and read as Dutch. */
function WithDutch({ text, dutch }: { text: string; dutch: string }) {
  const at = text.lastIndexOf(dutch);
  return (
    <>
      {text.slice(0, at)}
      <Dutch>{dutch}</Dutch>
      {text.slice(at + dutch.length)}
    </>
  );
}

/** "de gracht is the canal. The garden is de tuin.": it starts and ends with the Dutch words. */
function CorrectingLine({
  text,
  right = "",
  wrong = "",
  words,
}: {
  text: string;
  right: string | undefined;
  wrong: string | undefined;
  words: (nl: string) => ReactNode;
}) {
  const from = right && text.startsWith(right) ? right.length : 0;
  const to = wrong && text.endsWith(`${wrong}.`) ? text.length - wrong.length - 1 : text.length;
  return (
    <>
      {from ? <Dutch>{words(right)}</Dutch> : null}
      {text.slice(from, to)}
      {to < text.length ? (
        <>
          <Dutch>{words(wrong)}</Dutch>.
        </>
      ) : null}
    </>
  );
}

/** A note with its Dutch between « and ». */
function QuotedDutch({ text }: { text: string }) {
  return text.split(/(«[^»]*»)/).map((part, i) => (i % 2 ? <Dutch key={i}>{part}</Dutch> : part));
}

const Dutch = ({ children }: { children: ReactNode }) => (
  <span className="ex-dutch" lang="nl">
    {children}
  </span>
);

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
