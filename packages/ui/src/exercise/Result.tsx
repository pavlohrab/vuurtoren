import { RotateCcw } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Exercise } from "@app/core";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps, ExerciseFeedback } from "../ExerciseCard.js";
import { ResultSheet } from "../ResultSheet.js";
import { type Said, SayResult } from "../sayResult.js";
import { sentenceOf } from "./answered.js";
import { type TextPart, WordText, type WordTextProps } from "../WordText.js";
import { holdQuestion, InSentence } from "./InSentence.js";
import { isChoice, resultOf, typedMiss, wordOf } from "./resultOf.js";
import { fold, type Mode, SpeakButton, Tick } from "./shared.js";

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
  /** `useParts()`: the panel has two columns, and says nothing that stands over it already. */
  two: boolean;
  /** The sentence's English is in the exercise, over the panel. */
  englishShown: boolean;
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
  two,
  englishShown,
}: ResultProps) {
  const [opened, setOpened] = useState(false);
  const [arrivedAt] = useState(() => performance.now());
  // The frame's own live region says the result. Without a frame the panel is read itself.
  const inFrame = useContext(SayResult) !== null;
  const right = feedback.correct;
  // "I said it right" is gone after its press, and Continue takes the focus that it had.
  const go = useRef<HTMLButtonElement>(null);
  const wasRight = useRef(right);
  useLayoutEffect(() => {
    if (right && !wasRight.current && document.activeElement === document.body)
      go.current?.focus({ preventScroll: true });
    wasRight.current = right;
  }, [right]);
  const given = submitted ?? "";
  const {
    title: short,
    line,
    back,
    moved,
  } = resultOf(e, given, {
    ...feedback,
    streak,
    comesBack,
    topicBack,
    toWrite,
  });
  const typed = typedMiss(e, given, feedback);
  const better = e.kind === "use" && !!feedback.better;
  const inTitle = !right && isChoice(e);
  /** One word was asked, and on a computer it keeps its place. Its sentence opens on request. */
  const lone = two && ["meaning-choice", "word-choice", "gender"].includes(e.kind);
  const sentence =
    !lone || e.fromTopic
      ? undefined
      : (e.metIn ??
        (e.prompt.sentence
          ? { text: e.prompt.sentence, translation: e.prompt.translation }
          : undefined));
  /** The Dutch with its speaker, after a miss. The correcting line has the word already. */
  const showDutch =
    better ||
    (!right &&
      (!line || !!e.prompt.sentence) &&
      // The word and its speaker are on the sheet.
      !(lone && e.kind !== "word-choice"));
  /** Your own sentence, unchanged, stands on the sheet: here it has its speaker only. */
  const ownOnSheet = two && e.kind === "use" && !better;
  /** The missing word of a sentence, which on a computer stands in the title. */
  const missing =
    two && !right && !inTitle && e.kind !== "use" && resultDutch !== e.answer
      ? e.answer.replace(/\.$/, "")
      : "";
  const title = missing ? `${short}. The answer is ${missing}.` : short;
  const words = (text: WordTextProps["text"], sentence: string): ReactNode => (
    <WordText text={text} onWord={onWord && ((form, el) => onWord(form, sentence, el))} />
  );
  /** The sentence that the asked word stands in. */
  const answerIn = sentenceOf(e, undefined);
  const comes = back ? (
    <p className="ex-comes">
      <RotateCcw size={13} aria-hidden />
      {back}
    </p>
  ) : null;
  const more =
    topic && !right ? (
      <button type="button" className="k-link k-link--sm" onClick={topic.onOpen}>
        More about {topic.title}
      </button>
    ) : null;
  const another = onAnother ? (
    <button type="button" className="k-link k-link--sm" onClick={onAnother}>
      Another example
    </button>
  ) : null;
  /** The title with its Dutch word marked, where it has one. */
  const asked =
    missing || (inTitle && e.kind !== "meaning-choice" ? e.answer.replace(/\.$/, "") : "");
  const at = asked ? title.lastIndexOf(asked) : -1;
  const saidTitle =
    at < 0 ? [title] : [title.slice(0, at), { nl: asked }, title.slice(at + asked.length)];
  // Your own sentence that is wrong and not put right is no answer, so it is not said.
  const saidDutch = !inTitle && showDutch && !(e.kind === "use" && !right && !better);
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
      say={asSentences([
        saidTitle,
        saidDutch ? [{ nl: resultDutch }] : [],
        feedback.note ? [feedback.note] : [],
      ])}
      heading={
        <>
          {right ? <Tick /> : null}
          <span>
            {missing ? (
              <>
                {short}. The answer is{" "}
                {typed ? (
                  <Dutch>
                    <LetterDiff
                      answer={missing}
                      given={given}
                      label={missing}
                      words={onWord && ((parts) => words(parts, answerIn))}
                    />
                  </Dutch>
                ) : (
                  <Dutch>{words(missing, answerIn)}</Dutch>
                )}
                .
              </>
            ) : inTitle && e.kind !== "meaning-choice" ? (
              <WithDutch
                text={title}
                dutch={e.answer.replace(/\.$/, "")}
                words={mode === "gender" ? undefined : (nl) => words(nl, answerIn)}
              />
            ) : (
              title
            )}
          </span>
        </>
      }
      under={two ? comes : undefined}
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
            ref={go}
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
      {showDutch && !(ownOnSheet && !onSpeak) ? (
        <p className="ex-strip-dutch ex-dutch" lang="nl">
          {onSpeak ? (
            <SpeakButton
              onClick={() => say(spoken.text)}
              {...(spoken.sentence ? { label: "Play the sentence" } : { word: spoken.text })}
            />
          ) : null}
          {ownOnSheet ? null : (
            <span>
              {typed && resultDutch === e.answer ? (
                // The answer is the whole line: show it once, letter by letter.
                <LetterDiff
                  answer={e.answer}
                  given={given}
                  whole={two}
                  words={onWord && ((parts) => words(parts, answerIn))}
                />
              ) : given &&
                (mode === "scramble" || mode === "dictation" || mode === "say" || better) ? (
                words(markedParts(resultDutch, given), resultDutch)
              ) : (
                words(resultDutch, e.prompt.sentence ?? resultDutch)
              )}
            </span>
          )}
          {onSpeak && keys ? (
            <kbd className="ex-key ex-space-key" aria-hidden>
              Space
            </kbd>
          ) : null}
        </p>
      ) : null}
      {missing ? null : typed && resultDutch !== e.answer ? (
        <p className="ex-dutch" lang="nl">
          <LetterDiff
            answer={e.answer}
            given={given}
            words={onWord && ((parts) => words(parts, answerIn))}
          />
        </p>
      ) : !right && !inTitle && !typed && resultDutch !== e.answer && e.kind !== "use" ? (
        <p>
          Answer:{" "}
          <strong className="ex-dutch" lang="nl">
            {words(e.answer, answerIn)}
          </strong>
        </p>
      ) : null}
      {two ? null : comes}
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
      {e.prompt.translation && !englishShown && !sentence ? (
        <p className="ex-translation">{e.prompt.translation}</p>
      ) : null}
      {feedback.note ? <p className="ex-note">{feedback.note}</p> : null}
      {e.explanation ? (
        <p className="ex-explanation">
          <QuotedDutch text={e.explanation} />
        </p>
      ) : null}
      {more && !two ? <p>{more}</p> : null}
      {e.metIn && !e.fromTopic && !lone ? (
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
      {another && !two ? <p>{another}</p> : null}
      {sentence && opened ? <InSentence word={wordOf(e)} onWord={onWord} {...sentence} /> : null}
      {two && ((sentence && !opened) || more || another) ? (
        <div className="ex-result-links">
          {sentence && !opened ? (
            <button
              type="button"
              className="k-link k-link--sm"
              onClick={() => {
                holdQuestion();
                setOpened(true);
              }}
            >
              See it in a sentence
            </button>
          ) : null}
          {more}
          {another}
        </div>
      ) : null}
    </ResultSheet>
  );
}

/** What a screen reader hears: each part ends like a sentence before the next one. */
const asSentences = (parts: Exclude<Said, string>[]): Said =>
  parts
    .filter((p) => p.length)
    .flatMap((p, i, all) => {
      const end = p.map((x) => (typeof x === "string" ? x : x.nl)).join("");
      const stop = i < all.length - 1 && !/[.!?…]$/.test(end) ? ["."] : [];
      return [...(i ? [" "] : []), ...p, ...stop];
    });

/** An English line with its Dutch word in the reading letters, and read as Dutch. */
function WithDutch({
  text,
  dutch,
  words = (nl) => nl,
}: {
  text: string;
  dutch: string;
  words?: ((nl: string) => ReactNode) | undefined;
}) {
  const at = text.lastIndexOf(dutch);
  return (
    <>
      {text.slice(0, at)}
      <Dutch>{words(dutch)}</Dutch>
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
function markedParts(answer: string, given: string): TextPart[] {
  const theirs = given.split(/\s+/).filter(Boolean).map(fold);
  let n = -1;
  return answer.split(/(\s+)/).map((text) => {
    if (/^\s*$/.test(text)) return { text };
    n++;
    return fold(text) === theirs[n]
      ? { text, draw: (w) => <span>{w}</span> }
      : { text, draw: (w) => <u className="ex-diff">{w}</u> };
  });
}

/**
 * The right word letter by letter: green where it was right, red where it wasn't. A screen reader
 * has the word itself, or it would spell it. With `words` each of them opens its card.
 */
function LetterDiff({
  answer,
  given,
  label = `Answer: ${answer}`,
  whole = false,
  words,
}: {
  answer: string;
  given: string;
  label?: string;
  /** A word never breaks between its letters. */
  whole?: boolean;
  words?: ((parts: TextPart[]) => ReactNode) | undefined;
}) {
  const letters = [...answer].map((ch, k) => (
    <span
      key={k}
      aria-hidden={words ? true : undefined}
      className={given[k]?.toLowerCase() === ch.toLowerCase() ? "ok" : "no"}
      style={{ animationDelay: `${0.3 + k * 0.05}s` }}
    >
      {/* Each letter is its own box when it moves: a plain space would collapse. */}
      {ch === " " ? "\u00a0" : ch}
    </span>
  ));
  if (words) {
    const drawn = (at0: number) => (text: string, at: number) =>
      letters.slice(at0 + at, at0 + at + text.length);
    const before = label.endsWith(answer) ? label.slice(0, -answer.length) : "";
    return (
      <>
        {before ? <span className="k-sr">{before}</span> : null}
        <span className="ex-diff ex-letter-diff">
          {words(
            whole
              ? [...answer.matchAll(/\S+\s*/g)].map(({ 0: text, index }) => ({
                  text,
                  letters: drawn(index),
                  draw: (word) => <span className="ex-letter-word">{word}</span>,
                }))
              : [{ text: answer, letters: drawn(0) }],
          )}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="k-sr">{label}</span>
      <span className="ex-diff ex-letter-diff" aria-hidden>
        {whole
          ? [...answer.matchAll(/\S+\s*/g)].map(({ 0: word, index }) => (
              <span key={index} className="ex-letter-word">
                {letters.slice(index, index + word.length)}
              </span>
            ))
          : letters}
      </span>
    </>
  );
}
